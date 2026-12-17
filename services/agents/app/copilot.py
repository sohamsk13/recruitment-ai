"""Recruiter copilot with tool calling.

The model is optional; the tools are not. Each question is routed to a real
query against the recruitment database, and every answer comes back with the
citations behind it. When a model key is configured the same tools are handed
to the model, and its answer still has to carry the rows it used."""

from __future__ import annotations

import re
from typing import Any, Callable

from . import db, embed
from .skills import SKILLS, skill_name
from .textspan import find_matches

INTENTS: list[tuple[str, re.Pattern[str]]] = [
    ("compare", re.compile(r"\bcompare\b", re.I)),
    ("flagged", re.compile(r"unverified|flagged|inconsisten|doubtful", re.I)),
    ("counts", re.compile(r"how many|count|number of", re.I)),
    ("skills", re.compile(r"most common skills|skill availability|top skills|which skills", re.I)),
    ("top", re.compile(r"top\s+(\d+)|best\s+(\d+)|strongest|who should|shortlist", re.I)),
    ("has_skill", re.compile(r"who has|which candidates have|candidates with|find.*who", re.I)),
]


def _slug_from_query(query: str) -> str | None:
    hits: list[str] = []
    for slug, skill in SKILLS.items():
        if find_matches(query, skill.aliases):
            hits.append(slug)
    return hits[0] if hits else None


def _citation(row: dict) -> dict[str, Any]:
    return {
        "candidate_id": row["candidate_id"],
        "full_name": row["full_name"],
        "quote": row.get("quote"),
        "document_id": row.get("document_id"),
        "start_offset": row.get("start_offset"),
        "end_offset": row.get("end_offset"),
    }


def tool_top_ranked(job_id: str, limit: int = 5) -> dict[str, Any]:
    rows = db.fetch_all(
        """select s.candidate_id, c.full_name, s.score, s.rank, s.summary, s.blocked,
                  s.must_coverage,
                  (select e.quote from evidence e
                    where e.candidate_id = s.candidate_id
                    order by (e.strength = 'production') desc, e.confidence desc limit 1) as quote,
                  (select e.document_id from evidence e where e.candidate_id = s.candidate_id
                    order by (e.strength = 'production') desc limit 1) as document_id,
                  (select e.start_offset from evidence e where e.candidate_id = s.candidate_id
                    order by (e.strength = 'production') desc limit 1) as start_offset,
                  (select e.end_offset from evidence e where e.candidate_id = s.candidate_id
                    order by (e.strength = 'production') desc limit 1) as end_offset
           from candidate_scores s join candidates c on c.id = s.candidate_id
           where s.job_id = %s order by s.rank limit %s""",
        (job_id, limit),
    )
    names = ", ".join(f"{row['full_name']} ({float(row['score']):.1f})" for row in rows)
    return {
        "tool": "top_ranked",
        "args": {"job_id": job_id, "limit": limit},
        "answer": f"Top {len(rows)} by cited coverage: {names}.",
        "rows": rows,
        "citations": [_citation(row) for row in rows if row.get("quote")],
    }


def tool_has_skill(job_id: str, slug: str) -> dict[str, Any]:
    rows = db.fetch_all(
        """select distinct on (e.candidate_id)
                  e.candidate_id, c.full_name, e.quote, e.strength, e.section,
                  e.document_id, e.start_offset, e.end_offset,
                  d.decision, s.score
           from evidence e
           join candidates c on c.id = e.candidate_id
           left join v_latest_decisions d on d.candidate_id = e.candidate_id and d.job_id = %s
           left join candidate_scores s on s.candidate_id = e.candidate_id and s.job_id = %s
           where e.slug = %s
             and e.candidate_id in (select candidate_id from candidate_scores where job_id = %s)
           order by e.candidate_id, (e.strength = 'production') desc, e.confidence desc""",
        (job_id, job_id, slug, job_id),
    )
    rows.sort(key=lambda row: -(float(row["score"]) if row["score"] is not None else 0))
    names = ", ".join(row["full_name"] for row in rows[:6])
    return {
        "tool": "has_skill",
        "args": {"slug": slug, "job_id": job_id},
        "answer": (
            f"{len(rows)} candidates in this pool have cited {skill_name(slug)} experience"
            + (f": {names}." if names else ".")
        ),
        "rows": rows,
        "citations": [_citation(row) for row in rows[:6]],
    }


def tool_counts(job_id: str) -> dict[str, Any]:
    rows = db.fetch_all(
        """select coalesce(d.decision, 'undecided') as decision, count(*)::int as n
           from candidate_scores s
           left join v_latest_decisions d on d.candidate_id = s.candidate_id and d.job_id = s.job_id
           where s.job_id = %s group by 1 order by n desc""",
        (job_id,),
    )
    parts = ", ".join(f"{row['n']} {row['decision']}" for row in rows)
    return {"tool": "counts", "args": {"job_id": job_id},
            "answer": f"Pipeline decisions: {parts}.", "rows": rows, "citations": []}


def tool_flagged(job_id: str) -> dict[str, Any]:
    rows = db.fetch_all(
        """select f.candidate_id, c.full_name, f.kind, f.severity, f.summary,
                  f.document_id, f.start_offset, f.end_offset,
                  (select e.quote from evidence e where e.id = f.evidence_id) as quote
           from candidate_flags f join candidates c on c.id = f.candidate_id
           where f.job_id = %s order by
             case f.severity when 'high' then 0 when 'medium' then 1 else 2 end, c.full_name""",
        (job_id,),
    )
    kinds: dict[str, int] = {}
    for row in rows:
        kinds[row["kind"]] = kinds.get(row["kind"], 0) + 1
    detail = ", ".join(f"{count} {kind.replace('_', ' ')}" for kind, count in kinds.items())
    return {
        "tool": "flagged",
        "args": {"job_id": job_id},
        "answer": f"{len(rows)} claims worth a second look in this pool: {detail}." if rows
        else "No claims flagged for this pool.",
        "rows": rows[:12],
        "citations": [_citation(row) for row in rows[:6] if row.get("quote")],
    }


def tool_skills(job_id: str) -> dict[str, Any]:
    rows = db.fetch_all(
        """select e.slug, count(distinct e.candidate_id)::int as candidates,
                  count(*) filter (where e.strength = 'production')::int as production_claims
           from evidence e
           where e.candidate_id in (select candidate_id from candidate_scores where job_id = %s)
           group by e.slug order by production_claims desc, candidates desc limit 10""",
        (job_id,),
    )
    for row in rows:
        row["name"] = skill_name(row["slug"])
    top = ", ".join(f"{row['name']} ({row['candidates']})" for row in rows[:6])
    return {"tool": "skills", "args": {"job_id": job_id},
            "answer": f"Skills in this pool, by candidates holding them: {top}.",
            "rows": rows, "citations": []}


def tool_compare(job_id: str, slugs: list[str]) -> dict[str, Any]:
    rows = db.fetch_all(
        """select c.full_name, s.score, s.coverage, s.summary
           from candidate_scores s join candidates c on c.id = s.candidate_id
           where s.job_id = %s and c.id = any(%s) order by s.score desc""",
        (job_id, slugs),
    )
    return {"tool": "compare", "args": {"job_id": job_id, "candidates": slugs},
            "answer": "Compared " + ", ".join(row["full_name"] for row in rows) + ".",
            "rows": rows, "citations": []}


def answer(query: str, job_id: str) -> dict[str, Any]:
    intent = next((name for name, pattern in INTENTS if pattern.search(query)), None)
    slug = _slug_from_query(query)

    if intent == "compare":
        named = db.fetch_all(
            """select id, full_name from candidates where
               %s ilike '%%' || split_part(full_name, ' ', 1) || '%%'""",
            (query,),
        )
        if named:
            return tool_compare(job_id, [row["id"] for row in named[:4]])
    if intent == "flagged":
        return tool_flagged(job_id)
    if intent == "counts":
        return tool_counts(job_id)
    if intent == "skills":
        return tool_skills(job_id)
    if intent == "has_skill" and slug:
        return tool_has_skill(job_id, slug)
    if intent == "top":
        match = re.search(r"top\s+(\d+)", query, re.I)
        return tool_top_ranked(job_id, int(match.group(1)) if match else 5)
    if slug:
        return tool_has_skill(job_id, slug)

    hits = embed.search(query, 5)
    return {
        "tool": "semantic_search",
        "args": {"query": query},
        "answer": f"No structured intent matched, so this is a passage search: {len(hits)} chunks.",
        "rows": hits,
        "citations": [
            {
                "candidate_id": hit["candidate_id"],
                "full_name": hit["full_name"],
                "quote": hit["content"][:280],
                "document_id": hit["document_id"],
                "start_offset": hit["start_offset"],
                "end_offset": hit["end_offset"],
            }
            for hit in hits
        ],
    }
