"""Does the ranking find the people a recruiter would have found?

The product's claim is that a shortlist can be defended. That is only checkable
if someone can run the ranker over a pool whose right answers are already known,
then count what it got right, what it missed, and how it treated each group.
This module is that check.

It is deliberately blunt about small samples. A precision figure over eight
labelled candidates is arithmetic, not evidence, so every number here carries
whether the sample can support it and what it would take to get there. The
report is a pure function of its inputs, and those inputs are hashed, so a run
id reproduces the exact result it reported.

The ranking is the product's own: this calls rank.rank_candidates rather than
reimplementing the order, so the report cannot quietly measure a different
ranker from the one recruiters see.
"""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any

from .rank import rank_candidates

# What it takes for a number here to mean anything. These are conventions, not
# laws: below 30 labelled candidates and 5 known positives, precision@k is
# decided by one or two people, and a selection-rate comparison over a dozen
# candidates per group is noise with a decimal point on it.
MIN_LABELLED = 30
MIN_POSITIVES = 5
MIN_GROUP_SIZE = 30
# The four-fifths rule: a screen for a pattern worth investigating, not a test.
FOUR_FIFTHS = 0.80

POSITIVE = ("hired", "shortlisted")
OUTCOMES = ("hired", "shortlisted", "rejected")


def canonical(value: Any) -> str:
    """One spelling for the same data, so a hash identifies content rather than
    key order or whitespace."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def digest(value: Any) -> str:
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def _stable_numbers(value: Any) -> Any:
    """Every number as a float, recursively.

    The snapshot is stored as JSONB and read back through JavaScript, which turns
    1.0 into 1 and hands Python an int. Python then spells it "1" where it used to
    spell "1.0", the input hash changes and a run that was reproducible reports
    that it is not. Coercing every number to float makes the spelling depend on
    the value, not on which language last held it.
    """
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return float(round(value, 6))
    if isinstance(value, dict):
        return {key: _stable_numbers(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_stable_numbers(item) for item in value]
    return value


def normalise(payload: dict) -> dict:
    """The exact inputs a report is computed from: sorted, numeric, and free of
    anything the ranking does not read. Storing this is what makes a run id
    reproducible after the database has moved on."""
    k = int(payload.get("k") or 10)
    if k < 1 or k > 100:
        raise ValueError("k must be between 1 and 100")
    candidates = sorted(
        (
            {
                "candidate_id": str(candidate["candidate_id"]),
                "score": round(float(candidate.get("score") or 0.0), 2),
                "must_coverage": round(float(candidate.get("must_coverage") or 0.0), 3),
                "evidence_count": int(candidate.get("evidence_count") or 0),
                "coverage": _stable_numbers(candidate.get("coverage") or []),
            }
            for candidate in payload.get("candidates") or []
        ),
        key=lambda candidate: candidate["candidate_id"],
    )
    labels = sorted(
        (
            {
                "candidate_id": str(label["candidate_id"]),
                "outcome": str(label["outcome"]),
                "group_label": (str(label["group_label"]).strip()[:40] or None)
                if label.get("group_label")
                else None,
            }
            for label in payload.get("labels") or []
        ),
        key=lambda label: label["candidate_id"],
    )
    return {"k": k, "candidates": candidates, "labels": labels}


def rank_pool(candidates: list[dict]) -> list[dict]:
    """Order the pool with the product's ranker.

    Ties break on candidate id because sorted() is stable: without that, two
    candidates with identical scores would swap places depending on the order
    rows came back from Postgres, and the same run would not reproduce.
    """
    prepared = [
        {
            "candidate_id": candidate["candidate_id"],
            "score": candidate["score"],
            "coverage": candidate["coverage"],
            "evidence_count": candidate["evidence_count"],
            "must_coverage": candidate["must_coverage"],
        }
        for candidate in sorted(candidates, key=lambda candidate: candidate["candidate_id"])
    ]
    ordered = rank_candidates(prepared)
    return [
        {
            "candidate_id": result["candidate_id"],
            "rank": result["rank"],
            "score": round(float(result["score"]), 2),
            "must_coverage": round(float(result["must_coverage"]), 3),
            "evidence_count": int(result["evidence_count"]),
        }
        for result in ordered
    ]


def _wilson(successes: int, n: int, z: float = 1.96) -> list[float] | None:
    """95% interval for a proportion. Shown next to every rate, because a rate
    without its interval is the number that gets quoted and the uncertainty that
    gets forgotten."""
    if n <= 0:
        return None
    p = successes / n
    denominator = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denominator
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denominator
    return [round(max(0.0, centre - half), 4), round(min(1.0, centre + half), 4)]


def _ratio_ci(a: int, n1: int, b: int, n2: int, z: float = 1.96) -> list[float] | None:
    """Katz interval for a ratio of two proportions. Undefined when either side
    selected nobody, which is reported as no interval rather than as certainty."""
    if a <= 0 or b <= 0 or n1 <= 0 or n2 <= 0:
        return None
    ratio = (a / n1) / (b / n2)
    error = math.sqrt(1 / a - 1 / n1 + 1 / b - 1 / n2)
    return [round(ratio * math.exp(-z * error), 3), round(ratio * math.exp(z * error), 3)]


def _rate(numerator: int, denominator: int) -> float | None:
    if denominator <= 0:
        return None
    return round(numerator / denominator, 4)


def _group_table(ranked: list[dict], labels: dict[str, dict], k: int) -> list[dict]:
    order = {entry["candidate_id"]: entry["rank"] for entry in ranked}
    groups: dict[str, dict] = {}
    for candidate_id, label in labels.items():
        name = label.get("group_label")
        if not name:
            continue
        bucket = groups.setdefault(name, {"n_ranked": 0, "selected": 0, "n_labelled": 0, "positives": 0})
        bucket["n_labelled"] += 1
        if label["outcome"] in POSITIVE:
            bucket["positives"] += 1
        if candidate_id in order:
            bucket["n_ranked"] += 1
            if order[candidate_id] <= k:
                bucket["selected"] += 1
    table = []
    for name in sorted(groups):
        bucket = groups[name]
        table.append({
            "group": name,
            "n_ranked": bucket["n_ranked"],
            "selected": bucket["selected"],
            "selection_rate": _rate(bucket["selected"], bucket["n_ranked"]),
            "selection_rate_ci": _wilson(bucket["selected"], bucket["n_ranked"]),
            "n_labelled": bucket["n_labelled"],
            "positives": bucket["positives"],
            "positive_rate": _rate(bucket["positives"], bucket["n_labelled"]),
            "positive_rate_ci": _wilson(bucket["positives"], bucket["n_labelled"]),
            "supported": bucket["n_ranked"] >= MIN_GROUP_SIZE,
        })
    return table


def _impact(table: list[dict], rate_key: str, n_key: str) -> dict:
    """Lowest rate over highest, with whether the groups behind it are big enough
    to compare at all."""
    usable = [row for row in table if row[rate_key] is not None and row[n_key] > 0]
    if len(usable) < 2:
        return {
            "assessable": False,
            "ratio": None,
            "ratio_ci": None,
            "four_fifths_met": None,
            "lowest": None,
            "highest": None,
            "reason": "one group" if len(usable) < 2 else "no group has a rate",
        }
    lowest = min(usable, key=lambda row: row[rate_key])
    highest = max(usable, key=lambda row: row[rate_key])
    ratio = round(lowest[rate_key] / highest[rate_key], 3) if highest[rate_key] else None
    assessable = all(row[n_key] >= MIN_GROUP_SIZE for row in usable)
    selected_key = "selected" if rate_key == "selection_rate" else "positives"
    return {
        "assessable": assessable,
        "ratio": ratio,
        "ratio_ci": _ratio_ci(
            lowest[selected_key], lowest[n_key], highest[selected_key], highest[n_key]
        ),
        "four_fifths_met": None if ratio is None else ratio >= FOUR_FIFTHS,
        "lowest": {"group": lowest["group"], "rate": lowest[rate_key], "n": lowest[n_key]},
        "highest": {"group": highest["group"], "rate": highest[rate_key], "n": highest[n_key]},
        "reason": None if assessable else (
            f"at least one group has fewer than {MIN_GROUP_SIZE} candidates, "
            "so the ratio is a description of this pool, not a finding"
        ),
    }


def _labels(raw: list[dict], pool: set[str]) -> tuple[dict[str, dict], list[str]]:
    """Keep one label per candidate; a label for someone who was never scored is
    reported rather than dropped, because it is usually a mismatch between the
    file and the pool that the person importing needs to see."""
    labels: dict[str, dict] = {}
    unmatched: list[str] = []
    for label in raw:
        candidate_id = label["candidate_id"]
        if label["outcome"] not in OUTCOMES:
            raise ValueError(f"unknown outcome {label['outcome']!r}; use one of {', '.join(OUTCOMES)}")
        if candidate_id in labels:
            raise ValueError("a candidate appears twice in the labelled set")
        if candidate_id not in pool:
            unmatched.append(candidate_id)
            continue
        labels[candidate_id] = label
    return labels, unmatched


def report(payload: dict) -> dict:
    """The full report, plus the exact inputs and hashes that identify it."""
    inputs = normalise(payload)
    if not inputs["candidates"]:
        # Nothing has been scored for this requisition. A report of zeros would
        # read as "the ranker found nobody", which is a different and false claim.
        raise ValueError("no scored candidates for this requisition: run a screening pass first")
    ranked = rank_pool(inputs["candidates"])
    pool = {entry["candidate_id"] for entry in ranked}
    labels, unmatched = _labels(inputs["labels"], pool)

    k = inputs["k"]
    effective_k = min(k, len(ranked))
    top = ranked[:effective_k]
    positives = {cid for cid, label in labels.items() if label["outcome"] in POSITIVE}
    hits = [entry for entry in top if entry["candidate_id"] in positives]
    labelled_in_top = [entry for entry in top if entry["candidate_id"] in labels]
    misses = [
        {
            "candidate_id": entry["candidate_id"],
            "rank": entry["rank"],
            "score": entry["score"],
            "outcome": labels[entry["candidate_id"]]["outcome"],
        }
        for entry in ranked
        if entry["rank"] > effective_k and entry["candidate_id"] in positives
    ]
    surprises = [
        {
            "candidate_id": entry["candidate_id"],
            "rank": entry["rank"],
            "score": entry["score"],
            "outcome": labels[entry["candidate_id"]]["outcome"],
        }
        for entry in top
        if entry["candidate_id"] in labels and labels[entry["candidate_id"]]["outcome"] == "rejected"
    ]

    precision_supported = len(labels) >= MIN_LABELLED and len(positives) >= MIN_POSITIVES
    table = _group_table(ranked, labels, effective_k)
    fairness_assessed = len(table) >= 2
    fairness_supported = fairness_assessed and all(row["supported"] for row in table)

    if precision_supported and fairness_supported:
        verdict = "supported"
    elif precision_supported or fairness_supported:
        verdict = "partial"
    else:
        verdict = "insufficient"

    needs = {
        "labelled": {"have": len(labels), "need": MIN_LABELLED, "short_by": max(0, MIN_LABELLED - len(labels))},
        "positives": {"have": len(positives), "need": MIN_POSITIVES, "short_by": max(0, MIN_POSITIVES - len(positives))},
        "per_group": [
            {"group": row["group"], "have": row["n_ranked"], "need": MIN_GROUP_SIZE,
             "short_by": max(0, MIN_GROUP_SIZE - row["n_ranked"])}
            for row in table
        ],
    }

    if verdict == "insufficient":
        summary = (
            f"Not enough labelled candidates to conclude anything: {len(labels)} labelled "
            f"({len(positives)} known positives) against a floor of {MIN_LABELLED} and "
            f"{MIN_POSITIVES}. The figures below describe this pool only."
        )
    elif verdict == "partial":
        summary = (
            f"Partially supported: {len(labels)} labelled candidates clear the precision floor, "
            "but the group comparison does not have enough people per group."
        )
    else:
        summary = (
            f"Supported at this sample: {len(labels)} labelled candidates and at least "
            f"{MIN_GROUP_SIZE} per group."
        )

    body = {
        "k": k,
        "k_effective": effective_k,
        "sample": {
            "labelled": len(labels),
            "positives": len(positives),
            "negatives": sum(1 for label in labels.values() if label["outcome"] == "rejected"),
            "ranked": len(ranked),
            "labelled_in_top_k": len(labelled_in_top),
            "unlabelled_in_top_k": effective_k - len(labelled_in_top),
            "labels_unmatched": unmatched,
            "unlabelled_ranked": len(ranked) - len(labels),
        },
        "minimums": {
            "labelled": MIN_LABELLED,
            "positives": MIN_POSITIVES,
            "group": MIN_GROUP_SIZE,
            "four_fifths": FOUR_FIFTHS,
        },
        "precision": {
            "k": effective_k,
            "hits": len(hits),
            "hit_ids": [entry["candidate_id"] for entry in hits],
            "precision_at_k": _rate(len(hits), effective_k),
            "recall_at_k": _rate(len(hits), len(positives)),
            "precision_ci": _wilson(len(hits), effective_k),
            "supported": precision_supported,
        },
        "misses": misses,
        "surprises": surprises,
        "groups": table,
        "fairness": {
            "assessed": fairness_assessed,
            "supported": fairness_supported,
            "impact": _impact(table, "selection_rate", "n_ranked") if fairness_assessed else None,
            "label_impact": _impact(table, "positive_rate", "n_labelled") if fairness_assessed else None,
        },
        "needs": needs,
        "verdict": verdict,
        "summary": summary,
        "ranking": [
            {
                **entry,
                "outcome": labels[entry["candidate_id"]]["outcome"] if entry["candidate_id"] in labels else None,
                "group_label": labels[entry["candidate_id"]]["group_label"] if entry["candidate_id"] in labels else None,
                "in_top_k": entry["rank"] <= effective_k,
            }
            for entry in ranked
        ],
    }
    return {
        "inputs": inputs,
        "input_hash": digest(inputs),
        "result_hash": digest(body),
        "report": body,
    }
