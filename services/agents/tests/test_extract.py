from app.extract import extract
from tests.conftest import RESUME


def test_every_claim_is_a_verbatim_span():
    result = extract(RESUME)
    assert result["evidence"], "expected claims from the sample resume"
    for row in result["evidence"]:
        assert RESUME[row["start_offset"]:row["end_offset"]] == row["quote"]
        assert row["end_offset"] > row["start_offset"]


def test_strength_follows_the_section():
    by_slug = {}
    for row in extract(RESUME)["evidence"]:
        by_slug.setdefault(row["slug"], []).append(row)
    assert by_slug["kafka"][0]["strength"] == "production"
    assert by_slug["kafka"][0]["section"] == "experience"
    # A skills-list mention is weaker than a production sentence.
    strengths = {row["strength"] for row in by_slug["python"]}
    assert "production" not in strengths


def test_same_sentence_is_not_duplicated():
    rows = extract(RESUME)["evidence"]
    keys = [(row["slug"], row["start_offset"]) for row in rows]
    assert len(keys) == len(set(keys))


def test_hedged_language_is_downgraded():
    hedged = RESUME.replace(
        "- Ran services on Docker and Kubernetes in AWS.",
        "- Familiar with Docker and Kubernetes through coursework.",
    )
    rows = [row for row in extract(hedged)["evidence"] if row["slug"] == "docker"]
    assert rows
    assert rows[0]["strength"] in ("mention", "project")
