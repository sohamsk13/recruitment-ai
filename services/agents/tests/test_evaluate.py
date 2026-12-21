"""The accuracy and fairness report has to be arithmetic anyone can check, and it
has to refuse to be confident about a small sample. Both are tested here, along
with the property that makes a run id worth having: the same inputs produce the
same result, every time, in any order.
"""

from __future__ import annotations

import pytest

from app import evaluate


def pool(n: int, start: float = 100.0) -> list[dict]:
    """A pool whose scores descend with position, so the ranking is known before
    the report is asked for it."""
    return [
        {
            "candidate_id": f"00000000-0000-4000-8000-{index:012d}",
            "score": start - index,
            "must_coverage": 1.0 - index / (n * 2),
            "evidence_count": 10 - (index % 5),
            "coverage": [],
        }
        for index in range(n)
    ]


def labels_for(candidates: list[dict], positives: int, groups: dict[str, str] | None = None) -> list[dict]:
    rows = []
    for index, candidate in enumerate(candidates):
        rows.append({
            "candidate_id": candidate["candidate_id"],
            "outcome": "shortlisted" if index < positives else "rejected",
            "group_label": (groups or {}).get(candidate["candidate_id"]),
        })
    return rows


def test_precision_at_k_counts_only_labelled_positives_in_the_top_k():
    candidates = pool(10)
    labels = labels_for(candidates, positives=4)
    result = evaluate.report({"k": 5, "candidates": candidates, "labels": labels})
    report = result["report"]
    assert report["precision"]["hits"] == 4
    assert report["precision"]["precision_at_k"] == 0.8
    assert report["precision"]["recall_at_k"] == 1.0
    assert report["precision"]["k"] == 5


def test_a_positive_below_k_is_reported_as_a_miss_with_its_rank():
    candidates = pool(10)
    labels = labels_for(candidates, positives=2)
    # Move one known positive to the bottom of the pool: it is still someone a
    # recruiter would have shortlisted, and the ranking buried them.
    buried = candidates[0]
    labels = [row for row in labels if row["candidate_id"] != buried["candidate_id"]]
    labels.append({"candidate_id": buried["candidate_id"], "outcome": "hired", "group_label": None})
    candidates[0]["score"] = 1.0

    report = evaluate.report({"k": 2, "candidates": candidates, "labels": labels})["report"]
    misses = report["misses"]
    assert [miss["candidate_id"] for miss in misses] == [buried["candidate_id"]]
    assert misses[0]["outcome"] == "hired"
    assert misses[0]["rank"] > 2


def test_a_rejected_candidate_inside_the_top_k_is_reported_as_a_surprise():
    candidates = pool(6)
    labels = labels_for(candidates, positives=1)
    report = evaluate.report({"k": 3, "candidates": candidates, "labels": labels})["report"]
    assert [row["candidate_id"] for row in report["surprises"]] == [
        candidates[1]["candidate_id"],
        candidates[2]["candidate_id"],
    ]


def test_the_ranking_is_the_product_ranker_including_its_tie_break():
    # Same score, different must-have coverage: the ranker puts the higher
    # coverage first, so the report must too.
    candidates = [
        {"candidate_id": "b", "score": 50.0, "must_coverage": 0.2, "evidence_count": 1, "coverage": []},
        {"candidate_id": "a", "score": 50.0, "must_coverage": 0.9, "evidence_count": 1, "coverage": []},
    ]
    report = evaluate.report({"k": 1, "candidates": candidates, "labels": []})["report"]
    assert [row["candidate_id"] for row in report["ranking"]] == ["a", "b"]


def test_the_same_inputs_reproduce_the_same_result_whatever_order_they_arrive_in():
    candidates = pool(12)
    labels = labels_for(candidates, positives=5)
    first = evaluate.report({"k": 4, "candidates": candidates, "labels": labels})
    shuffled = evaluate.report({
        "k": 4,
        "candidates": list(reversed(candidates)),
        "labels": list(reversed(labels)),
    })
    assert first["input_hash"] == shuffled["input_hash"]
    assert first["result_hash"] == shuffled["result_hash"]
    assert first["report"] == shuffled["report"]


def test_a_different_k_is_a_different_result():
    candidates = pool(12)
    labels = labels_for(candidates, positives=5)
    four = evaluate.report({"k": 4, "candidates": candidates, "labels": labels})
    eight = evaluate.report({"k": 8, "candidates": candidates, "labels": labels})
    assert four["result_hash"] != eight["result_hash"]


def test_extra_fields_in_the_inputs_do_not_change_the_hash():
    candidates = pool(6)
    noisy = [dict(candidate, full_name="Someone", score_string="99") for candidate in candidates]
    plain = evaluate.report({"k": 3, "candidates": candidates, "labels": []})
    dressed = evaluate.report({"k": 3, "candidates": noisy, "labels": []})
    assert plain["input_hash"] == dressed["input_hash"]


def test_a_small_sample_is_reported_as_insufficient_rather_than_confident():
    candidates = pool(24)
    groups = {candidate["candidate_id"]: ("A" if index % 2 else "B") for index, candidate in enumerate(candidates)}
    labels = labels_for(candidates, positives=10, groups=groups)
    report = evaluate.report({"k": 8, "candidates": candidates, "labels": labels})["report"]
    assert report["verdict"] == "insufficient"
    assert report["precision"]["supported"] is False
    assert report["fairness"]["supported"] is False
    assert "Not enough labelled candidates" in report["summary"]
    assert report["needs"]["labelled"]["short_by"] == 6


def test_a_large_enough_sample_can_be_supported():
    candidates = pool(80)
    groups = {candidate["candidate_id"]: ("A" if index < 40 else "B") for index, candidate in enumerate(candidates)}
    labels = labels_for(candidates, positives=40, groups=groups)
    report = evaluate.report({"k": 40, "candidates": candidates, "labels": labels})["report"]
    assert report["verdict"] == "supported"
    assert report["precision"]["supported"] is True
    assert report["fairness"]["supported"] is True
    assert report["fairness"]["impact"]["assessable"] is True


def test_selection_rates_and_the_four_fifths_ratio_are_computed_per_group():
    candidates = pool(80)
    # Group A holds the top 40 by score, group B the rest; k=40 selects exactly
    # group A, which is the clearest possible disparity.
    groups = {candidate["candidate_id"]: ("A" if index < 40 else "B") for index, candidate in enumerate(candidates)}
    labels = labels_for(candidates, positives=40, groups=groups)
    report = evaluate.report({"k": 40, "candidates": candidates, "labels": labels})["report"]
    table = {row["group"]: row for row in report["groups"]}
    assert table["A"]["n_ranked"] == 40 and table["A"]["selected"] == 40
    assert table["A"]["selection_rate"] == 1.0
    assert table["B"]["selection_rate"] == 0.0
    impact = report["fairness"]["impact"]
    assert impact["ratio"] == 0.0
    assert impact["four_fifths_met"] is False
    assert impact["lowest"]["group"] == "B"
    assert impact["ratio_ci"] is None  # one side selected nobody: no interval claimed


def test_a_partial_disparity_gets_a_ratio_and_an_interval():
    candidates = pool(80)
    groups = {candidate["candidate_id"]: ("A" if index % 2 == 0 else "B") for index, candidate in enumerate(candidates)}
    labels = labels_for(candidates, positives=40, groups=groups)
    report = evaluate.report({"k": 30, "candidates": candidates, "labels": labels})["report"]
    impact = report["fairness"]["impact"]
    assert impact["ratio"] is not None
    assert impact["ratio_ci"] is not None
    assert impact["ratio_ci"][0] <= impact["ratio"] <= impact["ratio_ci"][1]


def test_one_group_is_not_a_comparison():
    candidates = pool(40)
    groups = {candidate["candidate_id"]: "A" for candidate in candidates}
    labels = labels_for(candidates, positives=20, groups=groups)
    report = evaluate.report({"k": 20, "candidates": candidates, "labels": labels})["report"]
    assert report["fairness"]["assessed"] is False
    assert report["fairness"]["impact"] is None


def test_a_label_for_someone_who_was_never_scored_is_reported_not_counted():
    candidates = pool(10)
    labels = labels_for(candidates, positives=2)
    labels.append({"candidate_id": "not-in-the-pool", "outcome": "hired", "group_label": None})
    report = evaluate.report({"k": 3, "candidates": candidates, "labels": labels})["report"]
    assert report["sample"]["labels_unmatched"] == ["not-in-the-pool"]
    assert report["sample"]["labelled"] == 10
    assert report["sample"]["positives"] == 2


def test_duplicate_labels_and_unknown_outcomes_are_refused():
    candidates = pool(4)
    with pytest.raises(ValueError):
        evaluate.report({
            "k": 2,
            "candidates": candidates,
            "labels": [
                {"candidate_id": candidates[0]["candidate_id"], "outcome": "hired"},
                {"candidate_id": candidates[0]["candidate_id"], "outcome": "rejected"},
            ],
        })
    with pytest.raises(ValueError):
        evaluate.report({
            "k": 2,
            "candidates": candidates,
            "labels": [{"candidate_id": candidates[0]["candidate_id"], "outcome": "maybe"}],
        })


def test_k_larger_than_the_pool_reports_the_pool_it_actually_used():
    candidates = pool(4)
    labels = labels_for(candidates, positives=2)
    report = evaluate.report({"k": 10, "candidates": candidates, "labels": labels})["report"]
    assert report["k"] == 10
    assert report["k_effective"] == 4
    assert report["precision"]["k"] == 4
    assert report["precision"]["precision_at_k"] == 0.5


def test_an_empty_pool_is_an_error_not_a_zero():
    with pytest.raises(ValueError):
        evaluate.report({"k": 5, "candidates": [], "labels": []})


def test_no_known_positives_leaves_recall_undefined():
    candidates = pool(6)
    labels = labels_for(candidates, positives=0)
    report = evaluate.report({"k": 3, "candidates": candidates, "labels": labels})["report"]
    assert report["precision"]["hits"] == 0
    assert report["precision"]["recall_at_k"] is None
    assert report["misses"] == []

def _as_javascript_sees_it(value):
    """What JSONB and JavaScript do to a snapshot: an integral float comes back
    as an int, and every object key comes back in a different order."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {key: _as_javascript_sees_it(item) for key, item in reversed(list(value.items()))}
    if isinstance(value, list):
        return [_as_javascript_sees_it(item) for item in value]
    return value


def test_a_snapshot_that_round_trips_through_jsonb_still_reproduces():
    # This is the defect the reproduce check caught: the stored snapshot went
    # through JSONB and JavaScript, 1.0 came back as 1, and the input hash
    # changed, so a run that was reproducible reported that it was not.
    candidates = pool(6)
    candidates[0]["coverage"] = [
        {"slug": "java", "weight": 1.0, "coverage": 1.0, "points": 1.0, "requirement": "must"},
        {"slug": "kafka", "weight": 0.5, "coverage": 0.6, "points": 0.3, "requirement": "nice"},
    ]
    labels = labels_for(candidates, positives=3)
    first = evaluate.report({"k": 3, "candidates": candidates, "labels": labels})
    stored = _as_javascript_sees_it(first["inputs"])
    again = evaluate.report(stored)
    assert again["input_hash"] == first["input_hash"]
    assert again["result_hash"] == first["result_hash"]
