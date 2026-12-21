"""Seed the demo database: org, recruiter, two requisitions, 24 synthetic
candidates, then run JD analysis and a full screening run for each job.

Usage (from the repo root, with the agent service deps installed):
    python seed/seed.py            # idempotent top-up
    python seed/seed.py --reset    # wipe demo rows first
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "agents"))
sys.path.insert(0, str(ROOT))

from app import db, evaluate, orchestrator, pipeline  # noqa: E402
from seed.candidates import all_candidates  # noqa: E402
from seed.jobs import JOBS  # noqa: E402

ORG = dict(name="Northwind Labs", slug="northwind")
RECRUITER = dict(name="Asha Rao", email="asha.rao@northwind.example", role="recruiter")


def reset() -> None:
    # Organizations stay: `users` hangs off them, and a truncate that cascades
    # through the org row would take every account with it. That is how a seed
    # reset left a deployed instance with no account able to sign in.
    with db.cursor() as cur:
        cur.execute("truncate audit_log, triage_decisions, candidate_scores, agent_runs,"
                    " evidence, document_chunks, documents, candidates, competencies, jobs,"
                    " evaluation_runs, evaluation_labels, evaluation_sets,"
                    " recruiters restart identity cascade")


def ensure_org() -> tuple[str, str]:
    # is_demo and retention_days are set here as well as in the migrations,
    # because a fresh database runs the migrations before anything is seeded and
    # their UPDATEs match no rows. That is exactly the case a new deployment
    # hits, and without this the demo organisation came out unflagged and with
    # no retention window.
    row = db.fetch_one(
        """insert into organizations (name, slug, is_demo, retention_days)
           values (%s, %s, true, 1)
           on conflict (slug) do update set
             name = excluded.name,
             is_demo = true,
             retention_days = coalesce(organizations.retention_days, excluded.retention_days)
           returning id""",
        (ORG["name"], ORG["slug"]),
    )
    org_id = row["id"]
    recruiter = db.fetch_one(
        """insert into recruiters (org_id, name, email, role) values (%s, %s, %s, %s)
           on conflict (email) do update set name = excluded.name returning id""",
        (org_id, RECRUITER["name"], RECRUITER["email"], RECRUITER["role"]),
    )
    return org_id, recruiter["id"]


def ensure_jobs(org_id: str, recruiter_id: str) -> list[str]:
    ids = []
    for job in JOBS:
        existing = db.fetch_one(
            "select id from jobs where org_id = %s and title = %s", (org_id, job["title"])
        )
        if existing:
            db.execute(
                """update jobs set raw_jd = %s, company = %s, location = %s, work_mode = %s,
                       salary_min_lpa = %s, salary_max_lpa = %s, updated_at = now()
                   where id = %s""",
                (job["raw_jd"], job["company"], job["location"], job["work_mode"],
                 job["salary_min_lpa"], job["salary_max_lpa"], existing["id"]),
            )
            ids.append(existing["id"])
        else:
            row = db.fetch_one(
                """insert into jobs (org_id, created_by, title, company, location, work_mode,
                       salary_min_lpa, salary_max_lpa, raw_jd)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s) returning id""",
                (org_id, recruiter_id, job["title"], job["company"], job["location"],
                 job["work_mode"], job["salary_min_lpa"], job["salary_max_lpa"], job["raw_jd"]),
            )
            ids.append(row["id"])
    return ids


# --------------------------------------------------------------- demo workflow
# A seed that only ingests candidates leaves an empty pipeline, and an empty
# pipeline is the first thing a reader judges. These moves are deterministic so
# the screenshots and the numbers in the README agree every time.
EXPECTED = {"jobs": 2, "candidates": 24, "documents": 24, "evidence": 525,
            "evaluation_sets": 1, "evaluation_labels": 24, "evaluation_runs": 1}
STAGE_PLAN = [("offer", 1), ("interview", 2), ("shortlisted", 10)]


def demo_workflow(org_id: str, job_id: str, recruiter_id: str) -> dict[str, int]:
    ranked = db.fetch_all(
        """select s.candidate_id, s.score from candidate_scores s
           where s.job_id = %s order by s.rank nulls last""",
        (job_id,),
    )
    # Idempotent: the demo rows are rebuilt, never appended.
    db.execute("delete from candidate_stages where job_id = %s", (job_id,))
    db.execute("delete from triage_decisions where job_id = %s", (job_id,))
    db.execute("delete from candidate_notes where job_id = %s", (job_id,))
    db.execute("delete from interviews where job_id = %s", (job_id,))

    stage_of: dict[str, str] = {}
    cursor = 0
    for stage, count in STAGE_PLAN:
        for row in ranked[cursor:cursor + count]:
            stage_of[row["candidate_id"]] = stage
        cursor += count
    for row in ranked[cursor:]:
        stage_of.setdefault(row["candidate_id"], "screening")

    for index, row in enumerate(ranked):
        candidate_id, stage = row["candidate_id"], stage_of[row["candidate_id"]]
        # A history, not a single row: applied, screened, then the current stage.
        for history_stage, age in (("applied", "9 days"), ("screening", "7 days")):
            db.execute(
                """insert into candidate_stages (org_id, job_id, candidate_id, stage, moved_by, created_at)
                   values (%s, %s, %s, %s, 'system', now() - %s::interval)""",
                (org_id, job_id, candidate_id, history_stage, age),
            )
        if stage != "screening":
            db.execute(
                """insert into candidate_stages (org_id, job_id, candidate_id, stage, moved_by, created_at)
                   values (%s, %s, %s, %s, 'asha.rao@northwind.example', now() - (%s || ' days')::interval)""",
                (org_id, job_id, candidate_id, stage, str(1 + (index % 4))),
            )
            db.execute(
                """insert into audit_log (org_id, actor, action, entity_type, entity_id, payload, created_at)
                   values (%s, 'asha.rao@northwind.example', 'stage.move', 'candidate', %s, %s,
                           now() - (%s || ' days')::interval)""",
                (org_id, candidate_id, json.dumps({"job_id": str(job_id), "to": stage}),
                 str(1 + (index % 4))),
            )
        # Decisions: everyone the recruiter advanced is a shortlist; the rest of
        # the pool carries the two reasons a real triage screen produces.
        if stage in ("offer", "interview", "shortlisted"):
            decision, reason = "shortlist", "strong_evidence"
        elif index < cursor + 3:
            decision, reason = "hold", "years_band"
        elif index < cursor + 6:
            decision, reason = "reject", "transferable_only"
        else:
            continue
        db.execute(
            """insert into triage_decisions (org_id, job_id, candidate_id, recruiter_id,
                   decision, reason_code, created_at)
               values (%s, %s, %s, %s, %s, %s, now() - interval '2 days')""",
            (org_id, job_id, candidate_id, recruiter_id, decision, reason),
        )
        db.execute(
            """insert into audit_log (org_id, actor, action, entity_type, entity_id, payload, created_at)
               values (%s, 'asha.rao@northwind.example', 'decision.record', 'candidate', %s, %s,
                       now() - interval '2 days')""",
            (org_id, candidate_id, json.dumps({"job_id": str(job_id), "decision": decision, "reason": reason})),
        )

    offer = [row["candidate_id"] for row in ranked if stage_of[row["candidate_id"]] == "offer"]
    interviews = [row["candidate_id"] for row in ranked if stage_of[row["candidate_id"]] == "interview"]
    shortlisted = [row["candidate_id"] for row in ranked if stage_of[row["candidate_id"]] == "shortlisted"]

    if offer:
        db.execute(
            """insert into candidate_notes (org_id, candidate_id, job_id, author, body, created_at)
               values (%s, %s, %s, 'Asha Rao', %s, now() - interval '1 day')""",
            (org_id, offer[0], job_id,
             "Strong ledger and reconciliation depth; the Kafka migration claim needs a live check in the interview."),
        )
        db.execute(
            """insert into candidate_notes (org_id, candidate_id, job_id, author, body, created_at)
               values (%s, %s, %s, 'Vikram Rao', %s, now() - interval '6 hours')""",
            (org_id, offer[0], job_id,
             "References line up with the resume spans. Comfortable on ownership, wants a clear on-call rota."),
        )
        db.execute(
            """insert into interviews (org_id, job_id, candidate_id, scheduled_at, mode, interviewer,
                   status, focus, feedback)
               values (%s, %s, %s, now() + interval '1 day', 'video', 'Asha Rao', 'scheduled', %s, null)""",
            (org_id, job_id, offer[0], ["system design", "payments domain"]),
        )
    for offset, candidate_id in enumerate(interviews, start=2):
        db.execute(
            """insert into interviews (org_id, job_id, candidate_id, scheduled_at, mode, interviewer,
                   status, focus, feedback)
               values (%s, %s, %s, now() + (%s || ' days')::interval, 'onsite', 'Vikram Rao',
                       'scheduled', %s, null)""",
            (org_id, job_id, candidate_id, str(offset), ["coding depth", "ownership"]),
        )
    if shortlisted:
        db.execute(
            """insert into interviews (org_id, job_id, candidate_id, scheduled_at, mode, interviewer,
                   status, focus, feedback)
               values (%s, %s, %s, now() - interval '2 days', 'phone', 'Asha Rao', 'completed', %s, %s)""",
            (org_id, job_id, shortlisted[0], ["screening call"],
             json.dumps({"recommendation": "yes", "notes": "Clear on the ledger work, move to the panel.",
                         "competencies": []})),
        )

    return {"offer": len(offer), "interview": len(interviews), "shortlisted": len(shortlisted)}


# --------------------------------------------------------------- evaluation
# The accuracy and fairness report needs a pool whose right answers are known.
# This loads one from the same JSON shape the import endpoint accepts, so the
# demo exercises the import path rather than a seed-only shortcut.
EVAL_FIXTURE = ROOT / "seed" / "eval" / "payments-round.json"


def ensure_evaluation(org_id: str, job_id: str) -> dict[str, int]:
    fixture = json.loads(EVAL_FIXTURE.read_text())
    emails = [label["email"].lower() for label in fixture["labels"]]
    found = db.fetch_all(
        "select id, lower(email) as email from candidates"
        " where org_id = %s and lower(email) = any(%s)",
        (org_id, emails),
    )
    by_email = {row["email"]: row["id"] for row in found}
    set_row = db.fetch_one(
        """insert into evaluation_sets (org_id, job_id, name, k, provenance)
           values (%s, %s, %s, %s, %s)
           on conflict (job_id, name) do update
             set k = excluded.k, provenance = excluded.provenance
           returning id""",
        (org_id, job_id, fixture["name"], fixture["k"], fixture["provenance"]),
    )
    set_id = set_row["id"]
    db.execute("delete from evaluation_labels where set_id = %s", (set_id,))
    db.execute("delete from evaluation_runs where set_id = %s", (set_id,))

    inserted = 0
    for label in fixture["labels"]:
        candidate_id = by_email.get(label["email"].lower())
        if not candidate_id:
            continue
        db.execute(
            """insert into evaluation_labels (org_id, set_id, candidate_id, outcome, group_label)
               values (%s, %s, %s, %s, %s)""",
            (org_id, set_id, candidate_id, label["outcome"], label.get("group")),
        )
        inserted += 1

    # One stored run, computed the way the API computes it, so the page has a
    # report to show a visitor who cannot start one (a run is a write).
    candidates = db.fetch_all(
        """select candidate_id, score::float8 as score, must_coverage::float8 as must_coverage,
                  evidence_count, coverage
             from candidate_scores where job_id = %s and org_id = %s""",
        (job_id, org_id),
    )
    labels = db.fetch_all(
        "select candidate_id, outcome, group_label from evaluation_labels"
        " where set_id = %s and org_id = %s",
        (set_id, org_id),
    )
    outcome = evaluate.report({"k": fixture["k"], "candidates": candidates, "labels": labels})
    db.execute(
        """insert into evaluation_runs
             (org_id, set_id, job_id, k, engine, inputs, input_hash, result, result_hash,
              sample_size, verdict)
           values (%s, %s, %s, %s, 'deterministic', %s, %s, %s, %s, %s, %s)""",
        (org_id, set_id, job_id, fixture["k"], json.dumps(outcome["inputs"]),
         outcome["input_hash"], json.dumps(outcome["report"]), outcome["result_hash"],
         outcome["report"]["sample"]["labelled"], outcome["report"]["verdict"]),
    )
    return {"labels": inserted, "unmatched": len(emails) - inserted,
            "verdict": outcome["report"]["verdict"]}


# --------------------------------------------------------------- seed assertions
def counts() -> dict[str, int]:
    row = db.fetch_one(
        """select (select count(*) from jobs) as jobs,
                  (select count(*) from candidates) as candidates,
                  (select count(*) from documents) as documents,
                  (select count(*) from evidence) as evidence,
                  (select count(*) from evaluation_sets) as evaluation_sets,
                  (select count(*) from evaluation_labels) as evaluation_labels,
                  (select count(*) from evaluation_runs) as evaluation_runs,
                  (select count(*) from v_evidence_integrity) as mismatched"""
    )
    return {key: int(value) for key, value in row.items()}


def verify(expected: dict[str, int] = EXPECTED, funnel: dict[str, int] | None = None) -> None:
    """Fail loudly when the seed drifts. A silent duplicate row is how a demo
    starts lying: the same resume ingested twice once doubled every claim."""
    actual = counts()
    problems = [
        f"{key}: expected {value}, found {actual.get(key)}"
        for key, value in expected.items()
        if actual.get(key) != value
    ]
    if actual["mismatched"]:
        problems.append(f"citation integrity: {actual['mismatched']} claims do not match their source span")
    if funnel:
        actual.update(funnel_counts())
        shortlisted = actual.get("shortlisted")
        if shortlisted is not None and not 8 <= shortlisted <= 12:
            problems.append(f"shortlisted: expected 8 to 12 for a working desk, found {shortlisted}")
        for stage in ("interview", "offer"):
            if stage in funnel and actual.get(stage) != funnel[stage]:
                problems.append(f"{stage}: expected {funnel[stage]}, found {actual.get(stage)}")
    if problems:
        raise SystemExit("SEED CHECK FAILED\n  " + "\n  ".join(problems) +
                         "\n  Fix the cause, or update EXPECTED in seed/seed.py deliberately.")
    print("seed check ok: " + json.dumps(actual))


def funnel_counts() -> dict[str, int]:
    rows = db.fetch_all(
        """select stage, count(*)::int as n from v_current_stage group by 1"""
    )
    return {row["stage"]: row["n"] for row in rows}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset", action="store_true")
    parser.add_argument("--skip-screen", action="store_true")
    parser.add_argument("--check", action="store_true", help="verify seed counts and exit")
    args = parser.parse_args()

    if args.check:
        actual = counts()
        actual.update(funnel_counts())
        verify(EXPECTED, {"interview": 2, "offer": 1})
        return
    if args.reset:
        reset()
    org_id, recruiter_id = ensure_org()
    job_ids = ensure_jobs(org_id, recruiter_id)
    print(f"org {org_id} recruiter {recruiter_id} jobs {len(job_ids)}")

    for index, candidate in enumerate(all_candidates(), start=1):
        result = pipeline.ingest_candidate({
            "text": candidate["text"],
            "filename": candidate["filename"],
            "org_slug": ORG["slug"],
        })
        print(f"  [{index:2d}] {result['profile']['full_name']:24s} "
              f"{result['evidence_count']:3d} claims {result['chunks']:2d} chunks")

    for job_id in job_ids:
        analysis = pipeline.analyze_job(job_id)
        musts = sum(1 for c in analysis["competencies"] if c["requirement"] == "must")
        print(f"analyzed {job_id}: {len(analysis['competencies'])} competencies "
              f"({musts} must) warnings={len(analysis['warnings'])}")
        if args.skip_screen:
            continue
        run_id = orchestrator.create_run(job_id)
        outcome = orchestrator.execute(run_id)
        rows = db.fetch_all(
            """select rank, score, blocked, c.full_name from candidate_scores s
               join candidates c on c.id = s.candidate_id
               where s.job_id = %s order by rank limit 5""",
            (job_id,),
        )
        print(f"  run {run_id} -> {outcome['status']}")
        for row in rows:
            print(f"    #{row['rank']:2d} {row['score']:6.2f} "
                  f"{'REVIEW ' if row['blocked'] else '       '}{row['full_name']}")

    if not args.skip_screen:
        # The primary requisition carries the working desk; the second req stays
        # at the top of the funnel so the funnel does not read as all-in.
        moved = demo_workflow(org_id, job_ids[0], recruiter_id)
        print(f"demo workflow {job_ids[0]}: {moved}")
        evaluation = ensure_evaluation(org_id, job_ids[0])
        print(f"labelled set on {job_ids[0]}: {evaluation}")

    # The agents worked before the recruiter did, so their audit rows sit behind
    # the human ones: an activity feed that opens on machine noise reads wrong.
    db.execute(
        """update audit_log set created_at = now() - interval '7 days'
           where actor like 'agent:%%' and action in ('candidate.ingest', 'job.analyze', 'job.score')"""
    )

    integrity = db.fetch_one("select count(*) as total, (select count(*) from v_evidence_integrity) as bad from evidence")
    print(json.dumps({"evidence_rows": integrity["total"],
                      "mismatched_citations": integrity["bad"]}))
    verify(EXPECTED, {"interview": 2, "offer": 1})


if __name__ == "__main__":
    main()
