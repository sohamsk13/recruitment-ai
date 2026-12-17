"""The model may propose, but only cited proposals survive."""

from app import llm

JD = "Requirements: strong Java and Spring Boot. Nice to have: Kafka."


class FakeProvider:
    name = "fake"
    available = True

    def __init__(self, payload):
        self.payload = payload

    def complete_json(self, system, user):
        return llm.Completion(self.payload, None, 42, self.name)

    def complete_text(self, system, user):
        return llm.Completion(None, "two sentence rationale", 11, self.name)


def test_uncited_model_claims_are_dropped(monkeypatch):
    payload = {"competencies": [
        {"slug": "java", "requirement": "must", "weight": 4, "quote": "strong Java"},
        {"slug": "rust", "requirement": "must", "weight": 3, "quote": "deep Rust experience"},
    ]}
    monkeypatch.setattr(llm, "provider", lambda: FakeProvider(payload))
    accepted, report = llm.propose_competencies(JD, [])
    assert [item["slug"] for item in accepted] == ["java"]
    assert report.proposed == 2
    assert report.rejected == 1
    assert report.tokens == 42
    assert JD[accepted[0]["jd_start"]:accepted[0]["jd_end"]] == accepted[0]["jd_quote"]


def test_no_provider_means_no_proposals(monkeypatch):
    monkeypatch.setattr(llm, "provider", lambda: llm.NullProvider())
    accepted, report = llm.propose_competencies(JD, [])
    assert accepted == []
    assert report.proposed == 0
