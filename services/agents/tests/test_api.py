"""HTTP surface of the agent service."""

import uuid

import pytest

from fastapi.testclient import TestClient

from app import db, pipeline
from app.main import app
from tests.conftest import RESUME

client = TestClient(app)


def test_health_reports_its_backends():
    body = client.get("/health").json()
    assert body["database"] == "up"
    assert "embeddings" in body
    assert body["llm"] in ("deterministic", "groq", "openai", "anthropic")
    assert body["llm_detail"]["provider"] == body["llm"]


def test_ingest_then_bundle_round_trip():
    email = f"api-{uuid.uuid4().hex[:6]}@example.com"
    response = client.post("/ingest", json={"text": RESUME, "filename": "api.txt", "email": email})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["evidence_count"] > 0

    bundle = client.get(f"/candidates/{body['candidate_id']}").json()
    assert bundle["candidate"]["email"] == email
    assert bundle["documents"][0]["text"] == RESUME
    assert any(item["evidence"] for item in bundle["other_evidence"])


def test_ingest_rejects_a_too_short_resume():
    response = client.post("/ingest", json={"text": "hi"})
    assert response.status_code == 422


def test_ingest_rejects_anything_that_is_not_plain_text():
    # The API refuses these before the hop; this is the same rule on this side.
    for payload in (
        {"text": RESUME, "filename": "cv.pdf"},
        {"text": RESUME, "mime_type": "application/pdf"},
        {"text": RESUME + "\x00\x01", "filename": "cv.txt"},
    ):
        response = client.post("/ingest", json=payload)
        assert response.status_code == 422, payload
        assert "plain text" in response.text


def test_search_returns_cited_chunks():
    body = client.get("/search", params={"q": "kafka event streaming", "k": 5}).json()
    assert body["results"]
    top = body["results"][0]
    assert top["content"]
    assert top["document_id"]
    assert 0 <= top["score"] <= 1.01


def test_integrity_endpoint_is_clean():
    body = client.get("/integrity").json()
    assert body["mismatched"] == 0


def test_similar_candidates_names_each_person_once():
    # A resume is several chunks, so the passage-level search returns one row per
    # matching chunk. The suggestion list is a list of people, not passages.
    row = db.fetch_one("select candidate_id from candidate_scores order by score desc limit 1")
    candidate_id = str(row["candidate_id"])
    similar = client.get(f"/candidates/{candidate_id}/similar").json()["candidates"]
    assert similar, "the pool is large enough to suggest somebody"
    ids = [str(item["candidate_id"]) for item in similar]
    assert len(ids) == len(set(ids))
    assert candidate_id not in ids


def test_ingest_leaves_nothing_behind_when_a_late_step_fails(monkeypatch):
    """A failure after the document insert must not leave a candidate behind.

    The pool runs autocommit, so without an explicit transaction the candidate
    and its document were committed before the claim insert ran, and a provider
    or embedding failure produced a half-ingested candidate that the API
    reported as an error.
    """
    email = f"rollback-{uuid.uuid4().hex[:6]}@example.com"

    def boom(*_args, **_kwargs):
        raise RuntimeError("embedding backend fell over")

    monkeypatch.setattr(pipeline.embed, "store_chunks", boom)
    with pytest.raises(RuntimeError):
        client.post("/ingest", json={"text": RESUME, "filename": "rb.txt", "email": email})
    assert db.fetch_one("select id from candidates where email = %s", (email,)) is None
    assert db.fetch_one(
        "select d.id from documents d join candidates c on c.id = d.candidate_id where c.email = %s",
        (email,),
    ) is None


def test_provider_retries_a_rate_limit_then_succeeds(monkeypatch):
    """One 429 from the provider must not cost the model pass."""
    import httpx

    from app import llm as llm_module

    calls = {"n": 0}

    class FakeResponse:
        status_code = 200
        headers = {}

        def raise_for_status(self):
            return None

        def json(self):
            return {"choices": [{"message": {"content": '{"ok": true}'}}], "usage": {"total_tokens": 7}}

    class RateLimited:
        status_code = 429
        headers = {"retry-after": "0"}

        def raise_for_status(self):
            raise httpx.HTTPStatusError("rate limited", request=None, response=None)

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            calls["n"] += 1
            return RateLimited() if calls["n"] == 1 else FakeResponse()

    monkeypatch.setattr(llm_module.httpx, "Client", FakeClient)
    monkeypatch.setattr(llm_module.time, "sleep", lambda _seconds: None)
    provider = llm_module.OpenAICompatibleProvider("key", "model")
    completion = provider.complete_json("system", "user")
    assert completion.data == {"ok": True}
    assert calls["n"] == 2


def test_provider_does_not_retry_a_bad_key(monkeypatch):
    import httpx

    from app import llm as llm_module

    calls = {"n": 0}

    class Unauthorised:
        status_code = 401
        headers = {}

        def raise_for_status(self):
            raise httpx.HTTPStatusError("unauthorised", request=None, response=None)

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            calls["n"] += 1
            return Unauthorised()

    monkeypatch.setattr(llm_module.httpx, "Client", FakeClient)
    monkeypatch.setattr(llm_module.time, "sleep", lambda _seconds: None)
    provider = llm_module.OpenAICompatibleProvider("key", "model")
    try:
        provider.complete_json("system", "user")
    except httpx.HTTPStatusError:
        pass
    else:  # pragma: no cover
        raise AssertionError("a 401 must surface, not be retried")
    assert calls["n"] == 1


def test_provider_does_not_retry_a_read_timeout(monkeypatch):
    """A slow provider must fall back at once, not three times over.

    The configured timeout is 45s; retrying a read timeout would hold an ingest
    request for over two minutes before the deterministic extraction ran.
    """
    import httpx

    from app import llm as llm_module

    calls = {"n": 0}

    class SlowClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            calls["n"] += 1
            raise httpx.ReadTimeout("provider did not answer")

    monkeypatch.setattr(llm_module.httpx, "Client", SlowClient)
    monkeypatch.setattr(llm_module.time, "sleep", lambda _seconds: None)
    provider = llm_module.OpenAICompatibleProvider("key", "model")
    with pytest.raises(httpx.ReadTimeout):
        provider.complete_json("system", "user")
    assert calls["n"] == 1


def test_provider_retries_a_connection_that_never_opened(monkeypatch):
    import httpx

    from app import llm as llm_module

    calls = {"n": 0}

    class FakeResponse:
        status_code = 200
        headers = {}

        def raise_for_status(self):
            return None

        def json(self):
            return {"choices": [{"message": {"content": '{"ok": 1}'}}], "usage": {"total_tokens": 3}}

    class FlakyClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                raise httpx.ConnectError("connection refused")
            return FakeResponse()

    monkeypatch.setattr(llm_module.httpx, "Client", FlakyClient)
    monkeypatch.setattr(llm_module.time, "sleep", lambda _seconds: None)
    provider = llm_module.OpenAICompatibleProvider("key", "model")
    assert provider.complete_json("system", "user").data == {"ok": 1}
    assert calls["n"] == 2


def test_request_id_is_carried_back():
    """The API's id comes back on the response, so both processes can be joined."""
    response = client.get("/health", headers={"x-request-id": "trace-abc-999"})
    assert response.headers.get("x-request-id") == "trace-abc-999"
