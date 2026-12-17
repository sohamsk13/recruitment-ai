"""Resume -> cited claims.

For every skill the registry knows, find the sentences that mention it and
keep the span verbatim. Nothing is inferred: if a sentence does not say it,
there is no row. The section a sentence lives in (experience, projects,
education, skills list) sets its strength, and cue words in the sentence
adjust it."""

from __future__ import annotations

from .skills import SKILLS
from .textspan import (
    confidence_for,
    extract_profile,
    find_matches,
    section_at,
    sentence_span,
    split_sections,
    strength_for,
)

STRENGTH_RANK = {"production": 3, "project": 2, "academic": 1, "mention": 0}
MAX_PER_SKILL = 3


def extract(text: str) -> dict:
    sections = split_sections(text)
    profile = extract_profile(text)
    evidence: list[dict] = []
    seen: set[tuple[str, int, int]] = set()

    for slug, skill in SKILLS.items():
        found: list[dict] = []
        for match_start, _match_end in find_matches(text, skill.aliases):
            start, end = sentence_span(text, match_start)
            key = (slug, start, end)
            if key in seen:
                continue
            quote = text[start:end]
            if not quote.strip():
                continue
            section = section_at(sections, match_start)
            strength = strength_for(section, quote)
            found.append({
                "slug": slug,
                "quote": quote,
                "start_offset": start,
                "end_offset": end,
                "section": section,
                "strength": strength,
                "confidence": confidence_for(strength, quote),
            })
            seen.add(key)
        found.sort(key=lambda row: (STRENGTH_RANK[row["strength"]], row["confidence"]), reverse=True)
        evidence.extend(found[:MAX_PER_SKILL])

    evidence.sort(key=lambda row: row["start_offset"])
    projects = []
    for section in sections:
        if section.name != "projects":
            continue
        for line in text[section.start:section.end].splitlines():
            stripped = line.strip(" •-*\t")
            if len(stripped) > 12:
                projects.append(stripped[:180])
    return {
        "profile": profile,
        "evidence": evidence,
        "skills": sorted({row["slug"] for row in evidence}),
        "projects": projects[:8],
        "sections": [{"name": s.name, "start": s.start, "end": s.end} for s in sections],
    }
