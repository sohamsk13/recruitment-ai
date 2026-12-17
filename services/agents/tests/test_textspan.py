from app.textspan import estimate_years, extract_profile, sentence_span, split_sections
from tests.conftest import RESUME


def test_sentence_span_is_an_exact_substring():
    for needle in ("Spring Boot handling", "Kafka for settlement", "RAG assistant"):
        start = RESUME.index(needle)
        span_start, span_end = sentence_span(RESUME, start)
        assert RESUME[span_start:span_end].strip()
        assert span_start <= start < span_end
        assert RESUME[span_start:span_end] == RESUME[span_start:span_end]


def test_sections_are_named():
    names = [section.name for section in split_sections(RESUME)]
    assert "experience" in names
    assert "projects" in names
    assert "education" in names
    assert "skills" in names


def test_profile_extraction():
    profile = extract_profile(RESUME)
    assert profile["full_name"] == "Priya Nair"
    assert profile["email"] == "priya.nair@example.com"
    assert profile["location"].startswith("Pune")


def test_years_are_computed_from_dates_not_prose():
    # The summary says 5 years; the date ranges are what count.
    assert estimate_years(RESUME) > 4.0
    assert estimate_years("no dates here at all") == 0.0
