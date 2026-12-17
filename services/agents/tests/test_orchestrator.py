"""The run graph: checkpoints, retries and resumability."""

import uuid

from app import config, db, orchestrator, pipeline
from seed.jobs import JOBS
from tests.conftest import RESUME


def _job(org: str) -> str:
    row = db.fetch_one(
        """insert into jobs (org_id, title, company, raw_jd)
           values (%s, %s, 'Test Co', %s) returning id""",
        (org, f"Backend Engineer {uuid.uuid4().hex[:6]}", JOBS[0]["raw_jd"]),
    )
    return row["id"]


def test_run_pauses_and_resumes_from_its_checkpoint(org, monkeypatch):
    job_id = _job(org)
    pipeline.analyze_job(job_id)
    pipeline.ingest_candidate({"text": RESUME, "filename": "a.txt",
                               "email": f"run-{uuid.uuid4().hex[:6]}@example.com"})

    monkeypatch.setattr(config, "PAUSE_AFTER", "extract")
    run_id = orchestrator.create_run(job_id)
    first = orchestrator.execute(run_id)
    assert first["status"] == "paused"
    paused = db.fetch_one("select * from agent_runs where id = %s", (run_id,))
    assert paused["status"] == "paused"
    assert [step["node"] for step in paused["steps"]] == ["plan", "load_candidates", "extract"]

    monkeypatch.setattr(config, "PAUSE_AFTER", "")
    second = orchestrator.execute(run_id, resume=True)
    assert second["status"] == "succeeded"
    finished = db.fetch_one("select * from agent_runs where id = %s", (run_id,))
    assert finished["status"] == "succeeded"
    assert [step["node"] for step in finished["steps"]] == orchestrator.NODES
    assert all(step["status"] == "succeeded" for step in finished["steps"])


def test_scoring_needs_a_competency_graph(org):
    job_id = _job(org)
    run_id = orchestrator.create_run(job_id)
    try:
        orchestrator.execute(run_id)
        raise AssertionError("expected the run to fail without a graph")
    except ValueError:
        pass
    failed = db.fetch_one("select * from agent_runs where id = %s", (run_id,))
    assert failed["status"] == "failed"
    assert "competency graph" in failed["error"]


def test_scoring_is_idempotent(org):
    job_id = _job(org)
    pipeline.analyze_job(job_id)
    candidate = pipeline.ingest_candidate({"text": RESUME, "filename": "b.txt",
                                           "email": f"idem-{uuid.uuid4().hex[:6]}@example.com"})
    run_id = orchestrator.create_run(job_id, [candidate["candidate_id"]])
    orchestrator.execute(run_id)
    first = db.fetch_all("select score, coverage from candidate_scores where job_id = %s", (job_id,))
    orchestrator.execute(orchestrator.create_run(job_id, [candidate["candidate_id"]]))
    second = db.fetch_all("select score, coverage from candidate_scores where job_id = %s", (job_id,))
    assert first == second
