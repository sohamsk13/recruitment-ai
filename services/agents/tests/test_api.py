"""HTTP surface of the agent service."""

import uuid

from fastapi.testclient import TestClient

from app import db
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
