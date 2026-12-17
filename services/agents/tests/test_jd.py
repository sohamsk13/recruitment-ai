from app.jd import analyze
from seed.jobs import JOBS

PAYMENTS = JOBS[0]["raw_jd"]


def test_competencies_cite_the_jd():
    result = analyze(PAYMENTS)
    assert result["competencies"]
    for competency in result["competencies"]:
        assert PAYMENTS[competency["jd_start"]:competency["jd_end"]] == competency["jd_quote"]


def test_musts_and_nices_are_separated():
    result = analyze(PAYMENTS)
    by_slug = {item["slug"]: item for item in result["competencies"]}
    assert by_slug["kafka"]["requirement"] == "must"
    assert by_slug["terraform"]["requirement"] == "nice"


def test_years_band_is_parsed():
    result = analyze(PAYMENTS)
    assert (result["min_years"], result["max_years"]) == (3.0, 6.0)


def test_wish_list_is_flagged():
    result = analyze(PAYMENTS)
    assert any("must-haves" in warning for warning in result["warnings"])


def test_contradictory_seniority_is_flagged():
    jd = "Junior Backend Engineer. Requirements: 8+ years of Java, Spring Boot and Kafka."
    result = analyze(jd)
    assert any("contradiction" in warning.lower() for warning in result["warnings"])
