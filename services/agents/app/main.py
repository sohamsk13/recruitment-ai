"""FastAPI service: the intelligence layer.

Node owns the recruiter-facing API and the read models. This service owns JD
analysis, resume ingestion, the screening graph and semantic retrieval."""

from __future__ import annotations

import os
from typing import Any

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import copilot, db, embed, evaluate, llm, orchestrator, pipeline, verify

app = FastAPI(title="Attest agent service", version="1.0.0")

# This service writes: ingest, screening runs, rediscovery, JD analysis. It has
# no authentication, and on a hosted platform it is reachable from the internet
# even when only the Node API is meant to be public. So it is read-only wherever
# it looks hosted, and ATTEST_READ_ONLY only unlocks writes locally.
HOSTED_MARKERS = (
    "RENDER",
    "RENDER_EXTERNAL_URL",
    "FLY_APP_NAME",
    "K_SERVICE",
    "WEBSITE_SITE_NAME",
    "DYNO",
    "ATTEST_HOSTED",
)


def read_only() -> bool:
    """A demo instance refuses every write. Writes are enabled explicitly with
    ATTEST_READ_ONLY=0, which is what a hosted instance with a signed-in
    recruiter in front of it runs."""
    flag = os.environ.get("ATTEST_READ_ONLY", "").strip().lower()
    if flag in ("0", "false", "no"):
        return False
    if flag in ("1", "true", "yes"):
        return True
    # Unset: a hosted platform is a demo, a laptop is not.
    return any(os.environ.get(marker) for marker in HOSTED_MARKERS)


def service_token() -> str:
    return os.environ.get("ATTEST_SERVICE_TOKEN", "").strip()


@app.middleware("http")
async def write_guard(request: Request, call_next):
    # Carry the API's request id back, so one report can be followed across both
    # processes: the caller's log line, the agents log line, and the response.
    request_id = request.headers.get("x-request-id", "")
    request.state.request_id = request_id
    write = request.method not in ("GET", "HEAD", "OPTIONS")
    if write and read_only():
        return JSONResponse(
            status_code=403,
            content={
                "detail": "this instance is a read-only demo over synthetic candidates; writes are disabled",
                "mode": "demo",
            },
        )
    # This service has no accounts of its own: the Node API holds them. When a
    # shared token is configured, only that API may write, so the service's own
    # public hostname is not a way around the API's sign-in.
    expected = service_token()
    if write and expected and request.headers.get("x-attest-service") != expected:
        return JSONResponse(
            status_code=403,
            content={
                "detail": "this service only accepts writes from the API",
                "mode": "service_token",
            },
        )
    response = await call_next(request)
    if request_id:
        response.headers["x-request-id"] = request_id
    return response


class IngestRequest(BaseModel):
    text: str = Field(min_length=80)
    # Which tenant this document belongs to. Dropped silently by the model
    # before, so every upload landed in the demo organisation.
    org_slug: str | None = None
    filename: str | None = None
    # Carried so the plain-text rule can be enforced here too, not only at the API.
    mime_type: str | None = None
    kind: str = "resume"
    full_name: str | None = None
    email: str | None = None
    phone: str | None = None
    location: str | None = None
    headline: str | None = None
    current_company: str | None = None
    current_title: str | None = None
    years_experience: float | None = None
    expected_ctc_lpa: float | None = None


class ScreenRequest(BaseModel):
    job_id: str
    candidate_ids: list[str] | None = None


class RediscoverRequest(BaseModel):
    job_id: str


class EvaluationCandidate(BaseModel):
    """One candidate as the ranker saw them. The coverage list is carried
    through because the ranking's tie-break reads it: a report that ordered the
    pool differently from the product would be measuring nothing."""

    candidate_id: str
    score: float = 0
    must_coverage: float = 0
    evidence_count: int = 0
    coverage: list[dict[str, Any]] = Field(default_factory=list)


class EvaluationLabel(BaseModel):
    candidate_id: str
    outcome: str
    group_label: str | None = None


class EvaluationRequest(BaseModel):
    k: int = 10
    candidates: list[EvaluationCandidate]
    labels: list[EvaluationLabel] = Field(default_factory=list)


@app.get("/health")
def health() -> dict[str, Any]:
    try:
        db.fetch_one("select 1 as ok")
        database = "up"
    except Exception as error:  # noqa: BLE001
        database = f"down: {error}"
    return {
        "status": "ok" if database == "up" else "degraded",
        "database": database,
        "embeddings": embed.backend(),
        "llm": llm.provider().name,
        "llm_detail": llm.describe(),
        "read_only": read_only(),
        "service_token_required": bool(service_token()),
    }


@app.post("/ingest")
def ingest(request: IngestRequest) -> dict[str, Any]:
    try:
        return pipeline.ingest_candidate(request.model_dump(exclude_none=True))
    except pipeline.ConflictError as error:
        # Not a bad payload: the caller already has this candidate. 409 says so
        # without inviting them to fix the request.
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/jobs/{job_id}/analyze")
def analyze(job_id: str) -> dict[str, Any]:
    try:
        return pipeline.analyze_job(job_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/screen")
def screen(request: ScreenRequest, tasks: BackgroundTasks,
           org_id: str | None = None) -> dict[str, Any]:
    _job_in_org(request.job_id, org_id)
    try:
        run_id = orchestrator.create_run(request.job_id, request.candidate_ids)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    tasks.add_task(_run_safely, run_id)
    return {"run_id": run_id, "status": "queued"}


@app.post("/runs/{run_id}/resume")
def resume(run_id: str, tasks: BackgroundTasks) -> dict[str, Any]:
    run = db.fetch_one("select id, status from agent_runs where id = %s", (run_id,))
    if not run:
        raise HTTPException(status_code=404, detail="run not found")
    if run["status"] not in ("paused", "failed"):
        raise HTTPException(status_code=409,
                            detail=f"run is {run['status']}, nothing to resume")
    tasks.add_task(_run_safely, run_id, True)
    return {"run_id": run_id, "status": "resuming"}


def _run_safely(run_id: str, resume: bool = False) -> None:
    try:
        orchestrator.execute(run_id, resume=resume)
    except Exception:  # noqa: BLE001 - the run row already carries the error
        pass


@app.get("/runs/{run_id}")
def get_run(run_id: str) -> dict[str, Any]:
    run = db.fetch_one("select * from agent_runs where id = %s", (run_id,))
    if not run:
        raise HTTPException(status_code=404, detail="run not found")
    return run


def _job_in_org(job_id: str, org_id: str | None) -> None:
    if not org_id:
        return
    if not db.fetch_one("select id from jobs where id = %s and org_id = %s", (job_id, org_id)):
        raise HTTPException(status_code=404, detail="job not found")


@app.get("/candidates/{candidate_id}")
def get_candidate(candidate_id: str, job_id: str | None = None,
                  org_id: str | None = None) -> dict[str, Any]:
    try:
        return pipeline.candidate_bundle(candidate_id, job_id, org_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/rediscover")
def rediscover(request: RediscoverRequest) -> dict[str, Any]:
    """Silver medallists: everyone this team already rejected elsewhere,
    re-ranked against the new requisition without touching the live shortlist."""
    rows = db.fetch_all(
        """select distinct candidate_id from triage_decisions
           where decision = 'reject' and job_id <> %s""",
        (request.job_id,),
    )
    ids = [row["candidate_id"] for row in rows]
    if not ids:
        return {"candidates": [], "considered": 0}
    ranked = pipeline.compute_scores(request.job_id, ids)
    candidates = db.fetch_all(
        """select id, full_name, headline, location, years_experience from candidates
           where id = any(%s)""",
        (ids,),
    )
    lookup = {row["id"]: row for row in candidates}
    out = []
    for result in ranked[:10]:
        person = lookup.get(result["candidate_id"], {})
        out.append({
            "candidate_id": result["candidate_id"],
            "full_name": person.get("full_name"),
            "headline": person.get("headline"),
            "location": person.get("location"),
            "years_experience": float(person["years_experience"]) if person.get("years_experience") else None,
            "score": result["score"],
            "rank": result["rank"],
            "summary": result["summary"],
            "gaps": result["gaps"][:3],
        })
    return {"candidates": out, "considered": len(ids)}


@app.post("/jobs/{job_id}/verify")
def run_verification(job_id: str) -> dict[str, Any]:
    try:
        return verify.verify_job(job_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.get("/candidates/{candidate_id}/similar")
def similar(candidate_id: str, k: int = 5, org_id: str | None = None) -> dict[str, Any]:
    if org_id and not db.fetch_one(
        "select id from candidates where id = %s and org_id = %s", (candidate_id, org_id)
    ):
        raise HTTPException(status_code=404, detail="candidate not found")
    return {"candidates": verify.similar_candidates(candidate_id, min(k, 10))}


@app.get("/copilot")
def ask(q: str, job_id: str, org_id: str | None = None) -> dict[str, Any]:
    if not q.strip():
        raise HTTPException(status_code=422, detail="question is empty")
    _job_in_org(job_id, org_id)
    result = copilot.answer(q, job_id)
    result["engine"] = llm.provider().name
    return result


@app.get("/search")
def search(q: str, k: int = 10, org_id: str | None = None) -> dict[str, Any]:
    if not q.strip():
        raise HTTPException(status_code=422, detail="query is empty")
    return {"query": q, "backend": embed.backend(),
            "results": embed.search(q, min(k, 25), org_id)}


@app.post("/evaluate")
def run_evaluation(request: EvaluationRequest) -> dict[str, Any]:
    """Score the ranker against a labelled set.

    Pure computation over the rows the API sends: this service does not read the
    labels, so the report cannot depend on state the caller did not snapshot.
    """
    try:
        return evaluate.report(request.model_dump())
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/integrity")
def integrity() -> dict[str, Any]:
    row = db.fetch_one(
        """select count(*) as total,
                  (select count(*) from v_evidence_integrity) as mismatched
           from evidence"""
    )
    return {"evidence_rows": row["total"], "mismatched": row["mismatched"]}
