"""Copilot: every answer is a real query, and it carries its citations."""

import uuid

from app import copilot, db, orchestrator, pipeline
from seed.jobs import JOBS
from tests.conftest import RESUME


def _prepared_job(org):
    job = db.fetch_one(
        """insert into jobs (org_id, title, company, raw_jd) values (%s, %s, 'Test Co', %s)
           returning id""",
        (org, f"Backend {uuid.uuid4().hex[:6]}", JOBS[0]["raw_jd"]),
    )
    pipeline.analyze_job(job["id"])
    slug = db.fetch_one("select slug from organizations where id = %s", (org,))["slug"]
    pipeline.ingest_candidate({"text": RESUME, "filename": "a.txt",
                               "email": f"copilot-{uuid.uuid4().hex[:6]}@example.com",
                               "org_slug": slug})
    orchestrator.execute(orchestrator.create_run(job["id"]))
    return job["id"]


def test_top_intent_returns_ranked_names_with_citations(org):
    job_id = _prepared_job(org)
    result = copilot.answer("top 3 for this requisition", job_id)
    assert result["tool"] == "top_ranked"
    assert "Priya Nair" in result["answer"]
    assert result["citations"]
    assert result["citations"][0]["quote"]


def test_skill_intent_finds_the_evidence(org):
    job_id = _prepared_job(org)
    result = copilot.answer("which candidates have kafka", job_id)
    assert result["tool"] == "has_skill"
    assert result["args"]["slug"] == "kafka"
    assert result["citations"]


def test_flagged_intent_reports_verification_output(org):
    job_id = _prepared_job(org)
    result = copilot.answer("which claims are unverified", job_id)
    assert result["tool"] == "flagged"


def test_unknown_question_falls_back_to_retrieval(org):
    job_id = _prepared_job(org)
    result = copilot.answer("someone comfortable with streaming ledgers", job_id)
    assert result["tool"] in ("semantic_search", "has_skill")
    assert result["rows"]
