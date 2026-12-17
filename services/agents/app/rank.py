"""Scoring and gap analysis.

The score is a weighted coverage of the recruiter's competency graph, where
coverage can only come from a cited claim. Adjacent skills give partial,
clearly labelled credit. A must-have with weak coverage caps the score and
flags the candidate as blocked instead of quietly rejecting them, and every
candidate gets a counterfactual: what the score would be if the top gap were
evidenced."""

from __future__ import annotations

from .skills import TRANSFERABLE, skill_name

STRENGTH_WEIGHT = {"production": 1.0, "project": 0.80, "academic": 0.65, "mention": 0.40}
TRANSFER_FACTOR = 0.60
STRONG = 0.85
PARTIAL = 0.50


def _direct_coverage(rows: list[dict]) -> tuple[float, str | None, list[str]]:
    if not rows:
        return 0.0, None, []
    best = 0.0
    best_strength = None
    for row in rows:
        strength = row["strength"]
        confidence = float(row["confidence"])
        value = STRENGTH_WEIGHT.get(strength, 0.4) * (0.6 + 0.4 * confidence)
        if value > best:
            best, best_strength = value, strength
    bonus = min(0.08, 0.03 * (len(rows) - 1))
    return min(1.0, best + bonus), best_strength, [row["id"] for row in rows]


def score_candidate(competencies: list[dict], evidence: list[dict]) -> dict:
    by_slug: dict[str, list[dict]] = {}
    for row in evidence:
        by_slug.setdefault(row["slug"], []).append(row)

    coverage: list[dict] = []
    earned = 0.0
    total = 0.0
    for competency in competencies:
        slug = competency["slug"]
        weight = float(competency["weight"])
        total += weight
        direct, strength, evidence_ids = _direct_coverage(by_slug.get(slug, []))
        cov = direct
        status = (
            "strong" if cov >= STRONG else
            "partial" if cov >= PARTIAL else
            "weak" if cov > 0 else
            "missing"
        )
        transferable_from = None
        if cov < PARTIAL:
            for adjacent, factor in TRANSFERABLE.get(slug, []):
                adj_direct, adj_strength, adj_ids = _direct_coverage(by_slug.get(adjacent, []))
                if adj_direct <= 0:
                    continue
                contribution = adj_direct * factor * TRANSFER_FACTOR
                if contribution > cov:
                    cov = contribution
                    transferable_from = adjacent
                    strength = adj_strength
                    evidence_ids = adj_ids
                    status = "transferable"
        earned += weight * cov
        coverage.append({
            "slug": slug,
            "name": competency["name"],
            "requirement": competency["requirement"],
            "weight": weight,
            "coverage": round(cov, 3),
            "status": status,
            "strength": strength,
            "evidence_ids": evidence_ids,
            "transferable_from": transferable_from,
            "points": round(weight * cov, 3),
        })

    score = 100.0 * earned / total if total else 0.0
    musts = [item for item in coverage if item["requirement"] == "must"]
    must_coverage = (
        sum(item["coverage"] for item in musts) / len(musts) if musts else 1.0
    )
    # "Blocked" means materially incomplete: fewer than half the must-haves are
    # evidenced. One soft gap should not flag an otherwise strong candidate.
    blocked = bool(musts) and must_coverage < PARTIAL

    gaps = [
        {
            "slug": item["slug"],
            "name": item["name"],
            "requirement": item["requirement"],
            "status": item["status"],
            "weight": item["weight"],
            "transferable_from": item["transferable_from"],
        }
        for item in coverage
        if item["status"] in ("missing", "weak", "transferable")
        and (item["requirement"] == "must" or item["status"] != "transferable")
    ]
    gaps.sort(key=lambda gap: (gap["requirement"] != "must", -gap["weight"]))

    counterfactuals = []
    if total:
        for item in coverage:
            if item["requirement"] != "must" or item["coverage"] >= 1:
                continue
            projected = 100.0 * (earned + item["weight"] * (1 - item["coverage"])) / total
            counterfactuals.append({
                "slug": item["slug"],
                "name": item["name"],
                "projected_score": round(min(100.0, projected), 1),
                "from_status": item["status"],
            })
    counterfactuals.sort(key=lambda item: -item["projected_score"])
    counterfactuals = counterfactuals[:2]

    return {
        "score": round(score, 2),
        "must_coverage": round(must_coverage, 3),
        "blocked": blocked,
        "coverage": coverage,
        "gaps": gaps[:6],
        "counterfactuals": counterfactuals,
        "summary": _summary(coverage, gaps, blocked, score),
        "evidence_count": len({eid for item in coverage for eid in item["evidence_ids"]}),
    }


def _summary(coverage: list[dict], gaps: list[dict], blocked: bool, score: float) -> str:
    musts = [item for item in coverage if item["requirement"] == "must"]
    covered = [item for item in musts if item["coverage"] >= PARTIAL]
    production = [item for item in covered if item["strength"] == "production"]
    parts = [f"Evidences {len(covered)} of {len(musts)} must-haves"]
    if production:
        parts.append(f"{len(production)} of them in production work")
    missing = [gap["name"] for gap in gaps if gap["requirement"] == "must" and gap["status"] == "missing"]
    transferable = [gap for gap in gaps if gap["status"] == "transferable"]
    if missing:
        parts.append("no evidence for " + ", ".join(missing[:3]))
    if transferable:
        gap = transferable[0]
        parts.append(
            f"{gap['name']} is only adjacent evidence via {skill_name(gap['transferable_from'])}"
        )
    text = "; ".join(parts) + "."
    if blocked:
        text += " At least one must-have has no usable evidence: review before rejecting."
    return text


def rank_candidates(results: list[dict]) -> list[dict]:
    """Assign rank; tie-break on must-have coverage, then evidence count."""
    def key(result: dict):
        must_cov = sum(
            item["coverage"] for item in result["coverage"] if item["requirement"] == "must"
        )
        return (-result["score"], -round(must_cov, 3), -result["evidence_count"])

    ordered = sorted(results, key=key)
    for index, result in enumerate(ordered, start=1):
        result["rank"] = index
    if ordered:
        top_score = ordered[0]["score"]
        for result in ordered:
            for counterfactual in result.get("counterfactuals", []):
                if counterfactual["projected_score"] > top_score and result["rank"] > 1:
                    counterfactual["would_take_rank"] = 1
                    counterfactual["beats_current_top"] = True
    return ordered
