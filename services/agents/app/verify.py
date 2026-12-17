"""Verification agent.

It never declares a claim false. It points at the text that makes a claim
worth a second look: a skill that only appears in a skills list, a stated
number of years that disagrees with the dates, two roles that overlap in
time, an experience section with no dates at all. Every flag carries the
span it came from, so the recruiter can judge it in one click."""

from __future__ import annotations

import json
import re
from typing import Any

from . import db
from .skills import skill_name
from .textspan import DATE_RANGE_RE, MONTHS, estimate_years, section_at, split_sections

STATED_YEARS_RE = re.compile(r"(\d{1,2}(?:\.\d)?)\s*\+?\s*years?", re.I)
MAX_FLAGS = 10


def _documents(candidate_id: str) -> list[dict]:
    return db.fetch_all(
        """select id, text from documents where candidate_id = %s order by created_at""",
        (candidate_id,),
    )


def _find_span(text: str, needle: str) -> tuple[int, int] | None:
    index = text.find(needle)
    if index < 0:
        return None
    return index, index + len(needle)


def _role_ranges(text: str) -> list[tuple[int, int, int, str]]:
    """(start_month, end_month, offset, quote) for each dated role line."""
    ranges: list[tuple[int, int, int, str]] = []
    for match in DATE_RANGE_RE.finditer(text):
        line_start = text.rfind("\n", 0, match.start()) + 1
        line_end = text.find("\n", match.end())
        if line_end == -1:
            line_end = len(text)
        quote = text[line_start:line_end].strip()
        if len(quote) > 200 or not quote:
            continue
        y1 = int(match.group("y1"))
        m1 = MONTHS.get((match.group("m1") or "jan").lower()[:3], 1)
        end_token = match.group("y2").lower()
        if end_token in ("present", "current", "now"):
            y2, m2 = 2026, 12
        else:
            y2 = int(end_token)
            m2 = MONTHS.get((match.group("m2") or "dec").lower()[:3], 12)
        ranges.append((y1 * 12 + m1, y2 * 12 + m2, line_start, quote))
    return ranges


def verify_candidate(candidate_id: str, job_id: str | None = None) -> list[dict]:
    documents = _documents(candidate_id)
    if not documents:
        return []
    document = documents[0]
    text: str = document["text"]
    sections = split_sections(text)
    flags: list[dict] = []

    wanted = None
    if job_id:
        rows = db.fetch_all("select slug from competencies where job_id = %s", (job_id,))
        wanted = {row["slug"] for row in rows}

    claims = db.fetch_all(
        """select id, slug, quote, start_offset, end_offset, section, strength
           from evidence where candidate_id = %s and document_id = %s""",
        (candidate_id, document["id"]),
    )
    best: dict[str, str] = {}
    best_row: dict[str, dict] = {}
    for row in claims:
        order = {"production": 3, "project": 2, "academic": 1, "mention": 0}
        if row["slug"] not in best or order[row["strength"]] > order[best[row["slug"]]]:
            best[row["slug"]] = row["strength"]
            best_row[row["slug"]] = row

    declared_only = [
        slug for slug, strength in best.items()
        if strength == "mention" and (wanted is None or slug in wanted)
    ]
    declared_only.sort(key=lambda slug: slug)
    for slug in declared_only[:6]:
        row = best_row[slug]
        flags.append({
            "kind": "declared_only",
            "severity": "low",
            "summary": f"{skill_name(slug)} is listed but never described in a role or project.",
            "document_id": document["id"],
            "evidence_id": row["id"],
            "start_offset": row["start_offset"],
            "end_offset": row["end_offset"],
        })

    summary_span = None
    stated = None
    for candidate_section in sections:
        if candidate_section.name not in ("summary", "other"):
            continue
        candidate_text = text[candidate_section.start:candidate_section.end]
        found = STATED_YEARS_RE.search(candidate_text)
        if found:
            summary_span, summary_text, stated = candidate_section, candidate_text, found
            break
    if summary_span and stated:
        stated = STATED_YEARS_RE.search(summary_text)
        if stated:
            computed = estimate_years(text)
            try:
                value = float(stated.group(1))
            except ValueError:
                value = None
            if value is not None and abs(value - computed) > 1.5:
                start = summary_span.start + stated.start()
                quote = summary_text[stated.start():stated.end()]
                flags.append({
                    "kind": "years_mismatch",
                    "severity": "medium",
                    "summary": (
                        f"Summary says {value:g} years; the dated roles add up to "
                        f"{computed:.1f} years."
                    ),
                    "document_id": document["id"],
                    "evidence_id": None,
                    "start_offset": start,
                    "end_offset": start + len(quote),
                })

    ranges = _role_ranges(text)
    for earlier, later in zip(ranges, ranges[1:]):
        if later[0] < earlier[1] - 1:
            flags.append({
                "kind": "overlapping_roles",
                "severity": "low",
                "summary": "Two dated roles overlap in time; confirm whether one was part-time.",
                "document_id": document["id"],
                "evidence_id": None,
                "start_offset": later[2],
                "end_offset": later[2] + len(later[3]),
            })
            break

    experience = next((s for s in sections if s.name == "experience"), None)
    if experience:
        has_dates = any(
            experience.start <= match.start() < experience.end
            for match in DATE_RANGE_RE.finditer(text)
        )
        if not has_dates:
            flags.append({
                "kind": "undated_experience",
                "severity": "medium",
                "summary": "The experience section carries no dates, so tenure cannot be checked.",
                "document_id": document["id"],
                "evidence_id": None,
                "start_offset": experience.start,
                "end_offset": min(experience.start + 120, experience.end),
            })

    return flags[:MAX_FLAGS]


def store_flags(candidate_id: str, org_id: str, job_id: str | None) -> int:
    flags = verify_candidate(candidate_id, job_id)
    with db.cursor() as cur:
        cur.execute(
            "delete from candidate_flags where candidate_id = %s and job_id is not distinct from %s",
            (candidate_id, job_id),
        )
        for flag in flags:
            cur.execute(
                """insert into candidate_flags (org_id, job_id, candidate_id, kind, severity,
                       summary, document_id, evidence_id, start_offset, end_offset)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict do nothing""",
                (org_id, job_id, candidate_id, flag["kind"], flag["severity"],
                 flag["summary"], flag["document_id"], flag["evidence_id"],
                 flag["start_offset"], flag["end_offset"]),
            )
    return len(flags)


def verify_job(job_id: str, candidate_ids: list[str] | None = None) -> dict[str, Any]:
    job = db.fetch_one("select org_id from jobs where id = %s", (job_id,))
    if not job:
        raise LookupError("job not found")
    if candidate_ids:
        ids = candidate_ids
    else:
        ids = [row["id"] for row in db.fetch_all(
            "select id from candidates where org_id = %s", (job["org_id"],))]
    total = 0
    by_kind: dict[str, int] = {}
    for candidate_id in ids:
        for flag in verify_candidate(candidate_id, job_id):
            by_kind[flag["kind"]] = by_kind.get(flag["kind"], 0) + 1
        total += store_flags(candidate_id, job["org_id"], job_id)
    return {"candidates": len(ids), "flags": total, "by_kind": by_kind}


def similar_candidates(candidate_id: str, limit: int = 5) -> list[dict]:
    """Nearest other candidates by resume-chunk embeddings, with the passage
    that matched so the suggestion is inspectable."""
    rows = db.fetch_all(
        """
        with mine as (
          select embedding from document_chunks
          where candidate_id = %s and embedding is not null limit 12
        ),
        scored as (
          -- one row per matching passage, not per candidate
          select other.candidate_id, other.content, other.document_id,
                 other.start_offset, other.end_offset,
                 avg(1 - (other.embedding <=> mine.embedding)) as similarity
          from document_chunks other
          cross join mine
          where other.candidate_id <> %s and other.embedding is not null
          group by other.candidate_id, other.content, other.document_id,
                   other.start_offset, other.end_offset
        ),
        best as (
          -- a person is suggested once, on their closest passage
          select distinct on (candidate_id) candidate_id, content, document_id,
                 start_offset, end_offset, similarity
          from scored
          order by candidate_id, similarity desc
        )
        select b.candidate_id, c.full_name, c.headline, b.content,
               b.document_id, b.start_offset, b.end_offset,
               round(b.similarity::numeric, 3) as similarity
        from best b
        join candidates c on c.id = b.candidate_id
        order by b.similarity desc
        limit %s
        """,
        (candidate_id, candidate_id, limit),
    )
    return rows
