"""Job description -> competency graph.

Deterministic and explainable: every competency carries the JD sentence it
came from, a must/nice verdict from the sentence's own wording, and a weight
the recruiter can change. The LLM path (llm.py) proposes extra competencies
through the same validation gate, so nothing lands without a citation."""

from __future__ import annotations

import re

from .skills import SKILLS, category_of, skill_name
from .textspan import find_matches, sentence_span

REQUIREMENTS_RE = re.compile(
    r"(what we need|requirements|qualifications|what you.ll bring|must.have|skills)", re.I
)
MUST_CUES = ("must", "required", "require", "strong", "proven", "hands-on", "handson",
             "expert", "solid", "deep", "extensive", "mandatory")
NICE_CUES = ("nice to have", "good to have", "plus", "bonus", "preferred", "preferably",
             "familiarity", "exposure", "advantage", "desirable", "optional")
YEARS_RE = re.compile(r"(\d{1,2})\s*(?:\+|-|–|to)?\s*(\d{1,2})?\s*(?:\+)?\s*years?", re.I)
SENIORITY_RE = re.compile(r"\b(intern|trainee|fresher|junior|associate|mid[- ]level|senior|staff|principal|lead)\b", re.I)
MAX_COMPETENCIES = 12


def _line_bounds(text: str, pos: int) -> tuple[int, int]:
    start = text.rfind("\n", 0, pos) + 1
    end = text.find("\n", pos)
    if end == -1:
        end = len(text)
    while start < pos and text[start].isspace():
        start += 1
    while end > pos and text[end - 1].isspace():
        end -= 1
    return start, end


def _section_heading(text: str, pos: int) -> str | None:
    """The nearest short non-bullet line above pos: the heading it sits under."""
    newline = chr(10)
    cursor = text.rfind(newline, 0, pos)
    for _ in range(6):
        if cursor <= 0:
            return None
        previous = text.rfind(newline, 0, cursor)
        line = text[previous + 1:cursor].strip()
        if line and len(line) < 60 and not line.startswith(("-", "•", "*")):
            return line
        cursor = previous
    return None


def _years(text: str) -> tuple[float | None, float | None]:
    candidates: list[tuple[float, float]] = []
    for match in YEARS_RE.finditer(text):
        low = float(match.group(1))
        high = float(match.group(2)) if match.group(2) else low
        if low <= 40 and high <= 40:
            candidates.append((low, high))
    if not candidates:
        return None, None
    low = min(c[0] for c in candidates)
    high = max(c[1] for c in candidates)
    return low, high


def analyze(jd_text: str) -> dict:
    """Return {competencies, min_years, max_years, seniority, warnings}."""
    lowered = jd_text.lower()
    warnings: list[str] = []
    per_slug: dict[str, dict] = {}

    for slug, skill in SKILLS.items():
        matches = find_matches(jd_text, skill.aliases)
        if not matches:
            continue
        best = None
        occurrences = 0
        for start, end in matches:
            s_start, s_end = sentence_span(jd_text, start)
            quote = jd_text[s_start:s_end]
            line_start, line_end = _line_bounds(jd_text, start)
            context = jd_text[line_start:line_end].lower()
            occurrences += 1
            heading = _section_heading(jd_text, start)
            in_requirements = bool(heading and REQUIREMENTS_RE.search(heading))
            if any(cue in context for cue in NICE_CUES):
                requirement, emphasis = "nice", 1.0
            elif any(cue in context for cue in MUST_CUES):
                requirement, emphasis = "must", 3.0
            elif in_requirements:
                requirement, emphasis = "must", 2.5
            else:
                requirement, emphasis = "must", 2.0
            candidate = {
                "slug": slug,
                "name": skill_name(slug),
                "category": category_of(slug),
                "requirement": requirement,
                "weight": emphasis,
                "jd_quote": quote,
                "jd_start": s_start,
                "jd_end": s_end,
                "context": context,
            }
            if best is None or (requirement == "must" and best["requirement"] == "nice") \
                    or emphasis > best["weight"]:
                best = candidate
        if best is None:
            continue
        best["occurrences"] = occurrences
        per_slug[slug] = best

    competencies = []
    for slug, item in per_slug.items():
        boost = min(1.2, 1 + 0.1 * (item["occurrences"] - 1))
        weight = item["weight"] * boost
        # Ways of working (mentoring, code review, agile) are real signals but
        # weaker predictors than a named technology: they start lighter and the
        # recruiter can raise them.
        if item["category"] == "practice":
            weight *= 0.6
        weight = round(min(10.0, max(0.5, weight)), 2)
        requirement = item["requirement"]
        if requirement == "must" and item["occurrences"] >= 3:
            rationale = f"Named {item['occurrences']} times in the JD and framed as a requirement."
        elif requirement == "must":
            rationale = "Listed in the JD as a requirement."
        else:
            rationale = "Mentioned as a plus rather than a requirement."
        competencies.append({
            "slug": slug,
            "name": item["name"],
            "category": item["category"],
            "requirement": requirement,
            "weight": weight,
            "rationale": rationale,
            "jd_quote": item["jd_quote"],
            "jd_start": item["jd_start"],
            "jd_end": item["jd_end"],
        })

    competencies.sort(key=lambda c: (c["requirement"] != "must", -c["weight"], c["name"]))
    if len(competencies) > MAX_COMPETENCIES:
        warnings.append(
            f"The JD names {len(competencies)} distinct skills; the graph keeps the {MAX_COMPETENCIES} "
            "strongest so the shortlist stays explainable."
        )
        competencies = competencies[:MAX_COMPETENCIES]

    min_years, max_years = _years(jd_text)
    seniority_match = SENIORITY_RE.search(jd_text)
    seniority = seniority_match.group(1).lower() if seniority_match else None
    if min_years is not None and max_years is not None and max_years - min_years > 8:
        warnings.append(
            f"The JD mixes a {min_years:g}-year and a {max_years:g}-year expectation; "
            "confirm the real band with the hiring manager."
        )
    if seniority in ("junior", "fresher", "trainee", "intern") and (min_years or 0) >= 5:
        warnings.append(
            f"Title reads {seniority} but the text asks for {min_years:g}+ years; "
            "that contradiction usually means the JD was copied from another role."
        )
    must_count = sum(1 for c in competencies if c["requirement"] == "must")
    if must_count > 9:
        warnings.append(
            f"{must_count} must-haves is a wish list, not a requirement. "
            "Consider demoting the weaker ones to nice-to-have."
        )

    return {
        "competencies": competencies,
        "min_years": min_years,
        "max_years": max_years,
        "seniority": seniority,
        "warnings": warnings,
    }
