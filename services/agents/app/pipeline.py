"""Business operations shared by the HTTP API, the graph runner and the
seed script. Each one is idempotent so a retried node or a replayed seed
cannot duplicate a claim."""

from __future__ import annotations

import hashlib
import json
import os

import psycopg
from typing import Any

from . import db, embed, jd as jd_module, llm, rank
from .extract import extract
from .skills import SKILLS


class ConflictError(ValueError):
    """The caller already has this candidate.

    Distinct from ValueError because it is not a bad request: the payload is
    fine and the answer is "you already have them", which the API turns into a
    409 rather than a 422.
    """


def _audit(cur, org_id: str, actor: str, action: str, entity_type: str,
           entity_id: str | None, payload: dict) -> None:
    cur.execute(
        """insert into audit_log (org_id, actor, action, entity_type, entity_id, payload)
           values (%s, %s, %s, %s, %s, %s::jsonb)""",
        (org_id, actor, action, entity_type, entity_id, json.dumps(payload, default=str)),
    )


def ingest_candidate(payload: dict[str, Any], actor: str = "agent:ingest") -> dict[str, Any]:
    """Parse one resume, store the document, and record its cited claims."""
    text = payload.get("text") or ""
    if len(text.strip()) < 80:
        raise ValueError("resume text is too short to extract anything from")
    # This service reads plain text and nothing else. The API refuses a PDF or an
    # image before it gets here; this is the same rule on the other side of the
    # hop, so a direct caller with the service token cannot slip bytes in either.
    mime = (payload.get("mime_type") or "").strip().lower()
    if mime and not mime.startswith("text/"):
        raise ValueError(f"cannot read {mime}: this service ingests plain text only")
    if "\x00" in text:
        raise ValueError("payload is not plain text: this service ingests plain text only")
    filename = (payload.get("filename") or "").strip()
    if filename:
        suffix = os.path.splitext(filename)[1].lower()
        if suffix not in {".txt", ".text", ".md", ".markdown", ".csv"}:
            raise ValueError(f"cannot read {suffix} files: this service ingests plain text only")
    parsed = extract(text)
    profile = dict(parsed["profile"])
    for key in ("full_name", "email", "phone", "location", "headline",
                "years_experience", "current_company", "current_title",
                "expected_ctc_lpa"):
        if payload.get(key) not in (None, ""):
            profile[key] = payload[key]
    if not profile.get("email"):
        digest = hashlib.sha1(text.encode()).hexdigest()[:10]
        profile["email"] = f"unknown-{digest}@attest.local"
    profile["full_name"] = profile.get("full_name") or "Unknown candidate"

    org = db.org_id(payload.get("org_slug"))
    # Ask the model before anything is written. A provider timeout then holds no
    # transaction open and leaves no half-ingested candidate behind, and the
    # writes below commit together or not at all.
    model_rows: list[dict] = []
    gate = llm.GateReport()
    if llm.provider().available:
        model_rows, gate = llm.propose_claims(text, list(SKILLS), parsed["skills"])

    with db.transaction() as cur:
        # The address is unique inside an organisation, not across the database.
        # A cross-tenant address therefore creates a candidate of this
        # organisation's own, and the same address twice in one organisation is
        # a conflict the caller resolves: merging two people silently because
        # they share an address is how a pool ends up with one record for two
        # candidates, and the earlier version did exactly that across tenants.
        cur.execute(
            "select id from candidates where org_id = %s and lower(email) = lower(%s)",
            (org, profile["email"]),
        )
        found = cur.fetchone()
        if found:
            candidate_id = found["id"]
            digest = hashlib.sha256(text.encode()).hexdigest()
            cur.execute(
                """select d.id,
                          (select count(*) from evidence e where e.document_id = d.id) as claims,
                          (select count(*) from document_chunks c where c.document_id = d.id) as chunks
                   from documents d where d.candidate_id = %s and d.sha256 = %s""",
                (candidate_id, digest),
            )
            same = cur.fetchone()
            if same:
                # Same bytes for the same person: re-ingesting must not duplicate
                # claims, so this stays a successful no-op.
                return {
                    "candidate_id": candidate_id,
                    "document_id": same["id"],
                    "profile": profile,
                    "evidence_count": 0,
                    "chunks": 0,
                    "skills": parsed["skills"],
                    "projects": parsed["projects"],
                    "duplicate": True,
                }
            raise ConflictError(
                f"{profile['email']} is already a candidate in this organisation; "
                "open that candidate instead of uploading them again"
            )

        try:
            cur.execute(
                """insert into candidates
                     (org_id, full_name, email, phone, location, headline, years_experience,
                      current_company, current_title, expected_ctc_lpa)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   returning id""",
                (org, profile["full_name"], profile["email"], profile.get("phone"),
                 profile.get("location"), profile.get("headline"), profile.get("years_experience"),
                 profile.get("current_company"), profile.get("current_title"),
                 profile.get("expected_ctc_lpa")),
            )
            candidate_id = cur.fetchone()["id"]
        except psycopg.errors.UniqueViolation as error:
            # Two requests for the same person in the same organisation, one
            # arriving while the other is inserting. The answer is the same as
            # the lookup above would have given.
            raise ConflictError(
                f"{profile['email']} is already a candidate; "
                "open that candidate instead of uploading them again"
            ) from error

        digest = hashlib.sha256(text.encode()).hexdigest()
        cur.execute(
            """select d.id,
                      (select count(*) from evidence e where e.document_id = d.id) as claims,
                      (select count(*) from document_chunks c where c.document_id = d.id) as chunks
               from documents d where d.candidate_id = %s and d.sha256 = %s""",
            (candidate_id, digest),
        )
        existing = cur.fetchone()
        if existing:
            # Same bytes, same candidate: re-ingesting must not duplicate claims.
            return {
                "candidate_id": candidate_id,
                "document_id": existing["id"],
                "profile": profile,
                "evidence_count": 0,
                "chunks": 0,
                "skills": parsed["skills"],
                "projects": parsed["projects"],
                "duplicate": True,
            }

        filename = payload.get("filename") or "resume.txt"
        cur.execute(
            """insert into documents (candidate_id, kind, filename, mime_type, text, sha256)
               values (%s, %s, %s, %s, %s, %s) returning id""",
            (candidate_id, payload.get("kind", "resume"), filename,
             payload.get("mime_type", "text/plain"), text,
             digest),
        )
        document_id = cur.fetchone()["id"]

        inserted = 0
        for row in parsed["evidence"]:
            cur.execute(
                """insert into evidence
                     (org_id, candidate_id, document_id, slug, quote, start_offset,
                      end_offset, section, strength, confidence, extractor)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (document_id, slug, start_offset) do nothing""",
                (org, candidate_id, document_id, row["slug"], row["quote"],
                 row["start_offset"], row["end_offset"], row["section"], row["strength"],
                 row["confidence"], payload.get("extractor", "deterministic")),
            )
            inserted += cur.rowcount
        model_inserted = 0
        extractor = f"model:{llm.provider().name}"
        for row in model_rows:
            cur.execute(
                """insert into evidence
                     (org_id, candidate_id, document_id, slug, quote, start_offset,
                      end_offset, section, strength, confidence, extractor)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (document_id, slug, start_offset) do nothing""",
                (org, candidate_id, document_id, row["slug"], row["quote"],
                 row["start_offset"], row["end_offset"], row["section"], row["strength"],
                 row["confidence"], extractor),
            )
            model_inserted += cur.rowcount
        chunk_count = embed.store_chunks(cur, document_id, candidate_id, text)
        _audit(cur, org, actor, "candidate.ingest", "candidate", candidate_id,
               {"document_id": document_id, "evidence": inserted, "chunks": chunk_count,
                "model_evidence": model_inserted, "model_proposed": gate.proposed,
                "model_rejected": gate.rejected})

    return {
        "candidate_id": candidate_id,
        "document_id": document_id,
        "profile": profile,
        "evidence_count": inserted,
        "chunks": chunk_count,
        "skills": parsed["skills"],
        "projects": parsed["projects"],
        "llm": {
            "provider": llm.provider().name,
            "model": getattr(llm.provider(), "model", None),
            "proposed": gate.proposed,
            "accepted": model_inserted,
            "rejected": gate.rejected,
            "reasons": gate.reasons[:5],
            "tokens": gate.tokens,
        },
    }


def analyze_job(job_id: str, actor: str = "agent:jd-analysis") -> dict[str, Any]:
    """Build the competency graph for a job, keeping recruiter edits."""
    with db.cursor() as cur:
        cur.execute("select * from jobs where id = %s", (job_id,))
        job = cur.fetchone()
        if not job:
            raise LookupError("job not found")
        result = jd_module.analyze(job["raw_jd"])
        competencies = result["competencies"]

        gate = llm.GateReport()
        proposals, gate = llm.propose_competencies(
            job["raw_jd"], [item["slug"] for item in competencies]
        )
        seen = {item["slug"] for item in competencies}
        for proposal in proposals:
            if proposal["slug"] in seen:
                continue
            competencies.append(proposal)
            seen.add(proposal["slug"])

        cur.execute("select slug from competencies where job_id = %s", (job_id,))
        previous = {row["slug"] for row in cur.fetchall()}
        removed = sorted(previous - seen)
        if removed:
            cur.execute(
                "delete from competencies where job_id = %s and slug = any(%s)",
                (job_id, removed),
            )

        for item in competencies:
            cur.execute(
                """insert into competencies
                     (job_id, name, slug, category, requirement, weight, rationale,
                      jd_quote, jd_start, jd_end)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (job_id, slug) do update set
                     name = excluded.name,
                     category = excluded.category,
                     rationale = excluded.rationale,
                     jd_quote = excluded.jd_quote,
                     jd_start = excluded.jd_start,
                     jd_end = excluded.jd_end""",
                (job_id, item["name"], item["slug"], item["category"], item["requirement"],
                 item["weight"], item["rationale"], item["jd_quote"], item["jd_start"],
                 item["jd_end"]),
            )

        cur.execute(
            """update jobs set min_years = %s, max_years = %s, seniority = %s,
                   analyzed_at = now(), updated_at = now()
               where id = %s""",
            (result["min_years"], result["max_years"], result["seniority"], job_id),
        )
        _audit(cur, job["org_id"], actor, "job.analyze", "job", job_id,
               {"competencies": len(competencies), "removed": removed,
                "llm_tokens": gate.tokens})

        cur.execute(
            """select id, slug, name, category, requirement, weight, rationale,
                      jd_quote, jd_start, jd_end
               from competencies where job_id = %s
               order by (requirement = 'must') desc, weight desc, name""",
            (job_id,),
        )
        graph = cur.fetchall()

    return {
        "job_id": job_id,
        "competencies": graph,
        "warnings": result["warnings"],
        "min_years": result["min_years"],
        "max_years": result["max_years"],
        "seniority": result["seniority"],
        "removed": removed,
        "llm": {"provider": llm.provider().name, "proposed": gate.proposed,
                "accepted": gate.accepted, "rejected": gate.rejected,
                "tokens": gate.tokens},
    }


def compute_scores(job_id: str, candidate_ids: list[str] | None = None) -> list[dict]:
    """Score and rank without writing anything. Used by screening and by the
    silver-medalist view, which must not disturb the live shortlist."""
    with db.cursor() as cur:
        cur.execute("select * from jobs where id = %s", (job_id,))
        job = cur.fetchone()
        if not job:
            raise LookupError("job not found")
        cur.execute(
            """select id, slug, name, requirement, weight from competencies
               where job_id = %s order by weight desc""",
            (job_id,),
        )
        competencies = cur.fetchall()
        if not competencies:
            raise ValueError("this job has no competency graph yet; analyze the JD first")

        if candidate_ids:
            cur.execute("select id from candidates where org_id = %s and id = any(%s)",
                        (job["org_id"], candidate_ids))
        else:
            cur.execute("select id from candidates where org_id = %s", (job["org_id"],))
        ids = [row["id"] for row in cur.fetchall()]

        cur.execute(
            """select id, candidate_id, slug, strength, confidence, section, quote
               from evidence where candidate_id = any(%s)""",
            (ids,),
        )
        rows = cur.fetchall()

    by_candidate: dict[str, list[dict]] = {}
    for row in rows:
        by_candidate.setdefault(row["candidate_id"], []).append(row)

    results = []
    for candidate_id in ids:
        scored = rank.score_candidate(competencies, by_candidate.get(candidate_id, []))
        scored["candidate_id"] = candidate_id
        results.append(scored)
    return rank.rank_candidates(results)


def score_job(job_id: str, run_id: str | None, candidate_ids: list[str] | None = None) -> list[dict]:
    job = db.fetch_one("select org_id from jobs where id = %s", (job_id,))
    if not job:
        raise LookupError("job not found")
    ranked = compute_scores(job_id, candidate_ids)
    with db.cursor() as cur:
        for result in ranked:
            cur.execute(
                """insert into candidate_scores
                     (org_id, job_id, candidate_id, run_id, score, rank, coverage, gaps,
                      counterfactuals, summary, evidence_count, blocked, engine, must_coverage)
                   values (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s::jsonb, %s, %s, %s, %s, %s)
                   on conflict (job_id, candidate_id) do update set
                     run_id = excluded.run_id, score = excluded.score, rank = excluded.rank,
                     coverage = excluded.coverage, gaps = excluded.gaps,
                     counterfactuals = excluded.counterfactuals, summary = excluded.summary,
                     evidence_count = excluded.evidence_count, blocked = excluded.blocked,
                     engine = excluded.engine, must_coverage = excluded.must_coverage,
                     computed_at = now()""",
                (job["org_id"], job_id, result["candidate_id"], run_id, result["score"],
                 result["rank"], json.dumps(result["coverage"], default=str),
                 json.dumps(result["gaps"], default=str),
                 json.dumps(result["counterfactuals"], default=str), result["summary"],
                 result["evidence_count"], result["blocked"], llm.provider().name,
                 result["must_coverage"]),
            )
        _audit(cur, job["org_id"], "agent:screening", "job.score", "job", job_id,
               {"candidates": len(ranked), "run_id": run_id})
    return ranked


def candidate_bundle(candidate_id: str, job_id: str | None = None,
                     org_id: str | None = None) -> dict[str, Any]:
    """Everything the evidence drawer needs: the profile, the source documents,
    and the claims grouped by competency."""
    with db.cursor() as cur:
        if org_id:
            cur.execute("select * from candidates where id = %s and org_id = %s",
                        (candidate_id, org_id))
        else:
            cur.execute("select * from candidates where id = %s", (candidate_id,))
        candidate = cur.fetchone()
        if not candidate:
            raise LookupError("candidate not found")
        cur.execute(
            """select id, filename, kind, text, created_at from documents
               where candidate_id = %s order by created_at""",
            (candidate_id,),
        )
        documents = cur.fetchall()
        cur.execute(
            """select slug, quote, start_offset, end_offset, section, strength,
                      confidence, document_id, id, extractor
               from evidence where candidate_id = %s order by start_offset""",
            (candidate_id,),
        )
        evidence = cur.fetchall()

    grouped: dict[str, list[dict]] = {}
    for row in evidence:
        grouped.setdefault(row["slug"], []).append(row)

    if not job_id:
        # A link without a requisition (similar candidates, activity feed) must not
        # render as a zero score: resolve the requisition this candidate was scored
        # against and answer for that one.
        resolved = db.fetch_one(
            """select job_id from candidate_scores
               where candidate_id = %s order by score desc, computed_at desc limit 1""",
            (candidate_id,),
        )
        job_id = str(resolved["job_id"]) if resolved else None

    competencies: list[dict] = []
    if job_id:
        with db.cursor() as cur:
            cur.execute(
                """select id, slug, name, category, requirement, weight, rationale,
                          jd_quote, jd_start, jd_end
                   from competencies where job_id = %s order by weight desc""",
                (job_id,),
            )
            competencies = cur.fetchall()
            cur.execute(
                "select * from candidate_scores where job_id = %s and candidate_id = %s",
                (job_id, candidate_id),
            )
            score = cur.fetchone()
    else:
        score = None

    strength_rank = {"production": 3, "project": 2, "academic": 1, "mention": 0}
    for competency in competencies:
        rows = grouped.get(competency["slug"], [])
        rows.sort(key=lambda row: (strength_rank.get(row["strength"], 0),
                                   float(row["confidence"])), reverse=True)
        if any(row["strength"] != "mention" for row in rows):
            # A skills-list mention adds nothing once a real sentence is cited.
            rows = [row for row in rows if row["strength"] != "mention"]
        competency["evidence"] = rows
    other = [
        {"slug": slug, "evidence": rows}
        for slug, rows in grouped.items()
        if not any(item["slug"] == slug for item in competencies)
    ]
    flags = db.fetch_all(
        """select id, kind, severity, summary, document_id, evidence_id, start_offset, end_offset
           from candidate_flags where candidate_id = %s
             and job_id is not distinct from %s order by created_at desc""",
        (candidate_id, job_id),
    )
    notes = db.fetch_all(
        """select id, author, body, created_at from candidate_notes
           where candidate_id = %s order by created_at desc limit 20""",
        (candidate_id,),
    )
    interviews = db.fetch_all(
        """select id, scheduled_at, duration_min, mode, interviewer, status, focus, feedback
           from interviews where candidate_id = %s order by scheduled_at desc limit 20""",
        (candidate_id,),
    )
    stage = db.fetch_one(
        "select stage from v_current_stage where candidate_id = %s and job_id = %s",
        (candidate_id, job_id),
    )
    decisions = db.fetch_all(
        """select decision, reason_code, note, created_at from triage_decisions
           where candidate_id = %s and job_id is not distinct from %s
           order by created_at desc limit 20""",
        (candidate_id, job_id),
    )
    return {
        "candidate": candidate,
        "job_id": job_id,
        "documents": documents,
        "competencies": competencies,
        "other_evidence": other,
        "score": score,
        "flags": flags,
        "notes": notes,
        "interviews": interviews,
        "stage": stage["stage"] if stage else None,
        "decisions": decisions,
    }
