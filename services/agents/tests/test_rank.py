from app.rank import rank_candidates, score_candidate

COMPETENCIES = [
    {"slug": "java", "name": "Java", "requirement": "must", "weight": 3.0},
    {"slug": "kafka", "name": "Kafka", "requirement": "must", "weight": 2.0},
    {"slug": "terraform", "name": "Terraform", "requirement": "nice", "weight": 1.0},
]


def claim(slug, strength="production", confidence=0.9, evidence_id=None):
    return {"id": evidence_id or slug + strength, "slug": slug, "strength": strength,
            "confidence": confidence, "quote": "q", "section": "experience"}


def test_no_evidence_scores_zero_and_flags_review():
    result = score_candidate(COMPETENCIES, [])
    assert result["score"] == 0
    assert result["blocked"] is True
    assert {gap["slug"] for gap in result["gaps"]} == {"java", "kafka", "terraform"}


def test_production_evidence_scores_higher_than_a_mention():
    strong = score_candidate(COMPETENCIES, [claim("java"), claim("kafka")])
    weak = score_candidate(COMPETENCIES, [claim("java", "mention", 0.4),
                                          claim("kafka", "mention", 0.4)])
    assert strong["score"] > weak["score"]
    assert strong["blocked"] is False
    assert weak["blocked"] is True


def test_missing_must_have_is_a_gap_but_not_a_silent_reject():
    result = score_candidate(COMPETENCIES, [claim("java")])
    assert result["blocked"] is True
    assert any(gap["slug"] == "kafka" and gap["status"] == "missing" for gap in result["gaps"])
    assert result["score"] > 0


def test_adjacent_skill_is_labelled_transferable():
    result = score_candidate(COMPETENCIES, [claim("java"), claim("rabbitmq")])
    kafka = next(item for item in result["coverage"] if item["slug"] == "kafka")
    assert kafka["status"] == "transferable"
    assert kafka["transferable_from"] == "rabbitmq"
    assert 0 < kafka["coverage"] < 0.5


def test_counterfactual_projects_the_score_if_the_gap_were_filled():
    result = score_candidate(COMPETENCIES, [claim("java")])
    assert result["counterfactuals"]
    top = result["counterfactuals"][0]
    assert top["slug"] == "kafka"
    assert top["projected_score"] > result["score"]


def test_rank_orders_and_ties_break_on_must_coverage():
    rows = [
        dict(candidate_id="a", score=70.0, evidence_count=3,
             coverage=[{"requirement": "must", "coverage": 0.9}]),
        dict(candidate_id="b", score=70.0, evidence_count=3,
             coverage=[{"requirement": "must", "coverage": 0.5}]),
        dict(candidate_id="c", score=80.0, evidence_count=1,
             coverage=[{"requirement": "must", "coverage": 0.4}]),
    ]
    ranked = rank_candidates(rows)
    assert [row["candidate_id"] for row in ranked] == ["c", "a", "b"]
    assert [row["rank"] for row in ranked] == [1, 2, 3]
