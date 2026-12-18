"""The model may propose candidate claims, but a claim whose quote is not in the
resume at those characters never reaches the database."""

from app import llm

RESUME = """Siddharth Menon
Senior AI engineer, agentic workflows

Experience
- Built a retrieval service in Python over Postgres, indexing 40 million documents.
- Led the migration of the ranking pipeline to a vector store with pgvector.

Skills
- Kubernetes, Terraform
"""


class FakeProvider:
    name = "fake"
    model = "fake-1"
    available = True

    def __init__(self, payload):
        self.payload = payload

    def complete_json(self, system, user):
        return llm.Completion(self.payload, None, 57, self.name)

    def complete_text(self, system, user):
        return llm.Completion(None, "rationale", 9, self.name)


def test_only_verbatim_quotes_become_claims(monkeypatch):
    payload = {"claims": [
        {"slug": "python", "quote": "Built a retrieval service in Python over Postgres",
         "strength": "production"},
        # the model invents a sentence that is not in the resume
        {"slug": "aws", "quote": "Ran the platform on AWS at scale", "strength": "production"},
        # a real substring, but only the heading: no evidence in it
        {"slug": "kubernetes", "quote": "Skills", "strength": "production"},
    ]}
    monkeypatch.setattr(llm, "provider", lambda: FakeProvider(payload))
    accepted, report = llm.propose_claims(RESUME, list(llm.SKILLS), ["postgres"])

    assert [row["slug"] for row in accepted] == ["python", "kubernetes"]
    assert report.proposed == 3
    assert report.rejected == 1
    assert "uncited: aws" in report.reasons
    for row in accepted:
        assert RESUME[row["start_offset"]:row["end_offset"]] == row["quote"]


def test_offsets_come_from_the_document_not_the_model(monkeypatch):
    quote = "Built a retrieval service in Python over Postgres"
    payload = {"claims": [{"slug": "python", "quote": quote, "start_offset": 999,
                           "end_offset": 1000}]}
    monkeypatch.setattr(llm, "provider", lambda: FakeProvider(payload))
    accepted, _ = llm.propose_claims(RESUME, list(llm.SKILLS), [])
    assert accepted[0]["start_offset"] == RESUME.index(quote)
    assert accepted[0]["end_offset"] == RESUME.index(quote) + len(quote)


def test_the_model_cannot_upgrade_a_mention_to_production(monkeypatch):
    payload = {"claims": [{"slug": "kubernetes", "quote": "Kubernetes, Terraform",
                           "strength": "production"}]}
    monkeypatch.setattr(llm, "provider", lambda: FakeProvider(payload))
    accepted, _ = llm.propose_claims(RESUME, list(llm.SKILLS), [])
    assert accepted[0]["strength"] == "mention"


def test_unknown_slugs_are_rejected(monkeypatch):
    payload = {"claims": [{"slug": "telepathy", "quote": "Kubernetes, Terraform"}]}
    monkeypatch.setattr(llm, "provider", lambda: FakeProvider(payload))
    accepted, report = llm.propose_claims(RESUME, list(llm.SKILLS), [])
    assert accepted == []
    assert report.reasons == ["unknown slug: telepathy"]


def test_a_provider_error_degrades_instead_of_raising(monkeypatch):
    class Broken:
        name = "broken"
        available = True

        def complete_json(self, system, user):
            raise RuntimeError("429 rate limited")

    monkeypatch.setattr(llm, "provider", lambda: Broken())
    accepted, report = llm.propose_claims(RESUME, list(llm.SKILLS), [])
    assert accepted == []
    assert report.reasons and "provider unavailable" in report.reasons[0]


def test_groq_is_selected_when_configured(monkeypatch):
    from app import config
    monkeypatch.setattr(config, "LLM_PROVIDER", "groq")
    monkeypatch.setattr(config, "GROQ_API_KEY", "gsk-test")
    monkeypatch.setattr(config, "LLM_MODEL", "")
    client = llm.provider()
    assert client.name == "groq"
    # The default, not a literal: this assertion is what broke CI the last time the
    # default model moved, and the point of the test is that a configured groq key
    # selects a model at all, not which one.
    assert client.model == config.DEFAULT_MODELS["groq"]
    assert client.base_url.startswith("https://api.groq.com/openai/v1")
    assert llm.describe()["available"] is True


def test_no_key_means_deterministic(monkeypatch):
    from app import config
    monkeypatch.setattr(config, "LLM_PROVIDER", "groq")
    monkeypatch.setattr(config, "GROQ_API_KEY", "")
    assert llm.provider().name == "deterministic"
    assert llm.describe() == {"provider": "deterministic", "model": None,
                              "available": False, "fallback": "deterministic"}


def test_a_provider_failure_names_the_status_and_message(monkeypatch):
    class Response:
        status_code = 401
        text = '{"error": {"message": "Invalid API Key"}}'

        def json(self):
            import json
            return json.loads(self.text)

    class Unauthorized(Exception):
        response = Response()

    class Broken:
        name = "broken"
        available = True

        def complete_json(self, system, user):
            raise Unauthorized("401 Unauthorized")

    monkeypatch.setattr(llm, "provider", lambda: Broken())
    _, report = llm.propose_claims(RESUME, list(llm.SKILLS), [])
    assert "401" in report.reasons[0]
    assert "Invalid API Key" in report.reasons[0]
