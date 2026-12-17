"""Candidate bundles for links that carry no requisition.

Similar-candidates and activity links point at /candidates/:id with no ?job_id=.
Before this was pinned, the bundle answered for no requisition at all, so every
score-dependent panel rendered empty and the page read as a zero match.
"""

import uuid

from app import db, pipeline
from tests.conftest import RESUME


def test_bundle_without_a_requisition_answers_for_the_scored_one():
    row = db.fetch_one(
        "select candidate_id, job_id from candidate_scores order by score desc limit 1"
    )
    bundle = pipeline.candidate_bundle(str(row["candidate_id"]))
    assert bundle["job_id"] == str(row["job_id"])
    assert bundle["score"] is not None
    assert bundle["score"]["score"] > 0
    assert bundle["competencies"], "a scored candidate must still carry the graph"


def test_unscreened_candidate_reports_no_score_rather_than_zero():
    email = f"bundle-{uuid.uuid4().hex[:6]}@example.com"
    ingested = pipeline.ingest_candidate(
        {"text": RESUME, "filename": "bundle.txt", "email": email}
    )
    bundle = pipeline.candidate_bundle(str(ingested["candidate_id"]))
    assert bundle["job_id"] is None
    assert bundle["score"] is None
    assert bundle["competencies"] == []
    assert bundle["documents"], "the resume still renders without a requisition"
