"""The screening graph.

A small durable state machine rather than a heavyweight framework: named
nodes, an append-only step log, a checkpoint after every node, retries on a
node that throws, and a resume path that continues from the last completed
node. `ATTEST_PAUSE_AFTER=<node>` stops the run cleanly after that node so the
resume path can be exercised (and tested) for real."""

from __future__ import annotations

import json
import time
from typing import Any, Callable

from . import config, db, embed, llm, pipeline, verify
from .extract import extract
from .skills import SKILLS

NODES = ["plan", "load_candidates", "extract", "score", "verify", "explain", "finalize"]
MAX_ATTEMPTS = 3


def _load_run(run_id: str) -> dict[str, Any]:
    run = db.fetch_one("select * from agent_runs where id = %s", (run_id,))
    if not run:
        raise LookupError("run not found")
    return run


def create_run(job_id: str, candidate_ids: list[str] | None = None,
               kind: str = "screen") -> str:
    job = db.fetch_one("select id, org_id from jobs where id = %s", (job_id,))
    if not job:
        raise LookupError("job not found")
    row = db.fetch_one(
        """insert into agent_runs (org_id, job_id, kind, status, engine, checkpoint)
           values (%s, %s, %s, 'queued', %s, %s::jsonb) returning id""",
        (job["org_id"], job_id, kind, llm.provider().name,
         json.dumps({"candidate_ids": candidate_ids or []}, default=str)),
    )
    return row["id"]


def _set(run_id: str, **fields) -> None:
    assignments = ", ".join(f"{key} = %s" for key in fields)
    db.execute(f"update agent_runs set {assignments} where id = %s",
               (*fields.values(), run_id))


def _ensure_evidence(candidate_id: str, org_id: str) -> dict[str, int]:
    """Extract claims for any document that has none yet. Idempotent.

    The deterministic extractor runs first and always. When a model is
    configured it proposes further claims through the same citation gate, and
    those rows are marked with the extractor that produced them so the cockpit
    can say which engine a claim came from."""
    documents = db.fetch_all(
        """select d.id, d.text,
                  (select count(*) from evidence e where e.document_id = d.id) as claims,
                  (select count(*) from document_chunks c where c.document_id = d.id) as chunks
           from documents d where d.candidate_id = %s""",
        (candidate_id,),
    )
    added = 0
    model_added = 0
    proposed = 0
    rejected = 0
    for document in documents:
        if document["claims"] == 0:
            parsed = extract(document["text"])
            with db.cursor() as cur:
                for row in parsed["evidence"]:
                    cur.execute(
                        """insert into evidence
                             (org_id, candidate_id, document_id, slug, quote, start_offset,
                              end_offset, section, strength, confidence, extractor)
                           values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'deterministic')
                           on conflict (document_id, slug, start_offset) do nothing""",
                        (org_id, candidate_id, document["id"], row["slug"], row["quote"],
                         row["start_offset"], row["end_offset"], row["section"],
                         row["strength"], row["confidence"]),
                    )
                    added += cur.rowcount
            client = llm.provider()
            if client.available:
                model_rows, gate = llm.propose_claims(
                    document["text"], list(SKILLS), parsed["skills"]
                )
                proposed += gate.proposed
                rejected += gate.rejected
                with db.cursor() as cur:
                    for row in model_rows:
                        cur.execute(
                            """insert into evidence
                                 (org_id, candidate_id, document_id, slug, quote,
                                  start_offset, end_offset, section, strength, confidence,
                                  extractor)
                               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                               on conflict (document_id, slug, start_offset) do nothing""",
                            (org_id, candidate_id, document["id"], row["slug"],
                             row["quote"], row["start_offset"], row["end_offset"],
                             row["section"], row["strength"], row["confidence"],
                             f"model:{client.name}"),
                        )
                        model_added += cur.rowcount
        if document["chunks"] == 0:
            with db.cursor() as cur:
                embed.store_chunks(cur, document["id"], candidate_id, document["text"])
    return {"deterministic": added, "model": model_added,
            "proposed": proposed, "rejected": rejected}


def node_plan(run: dict, state: dict) -> tuple[dict, str]:
    job = db.fetch_one("select * from jobs where id = %s", (run["job_id"],))
    if not job:
        raise LookupError("job vanished")
    competencies = db.fetch_all(
        "select slug, requirement, weight from competencies where job_id = %s",
        (run["job_id"],),
    )
    if not competencies:
        raise ValueError("no competency graph: run JD analysis first")
    state["org_id"] = job["org_id"]
    state["job_title"] = job["title"]
    state["competency_count"] = len(competencies)
    state["must_count"] = sum(1 for row in competencies if row["requirement"] == "must")
    return state, f"{state['competency_count']} competencies ({state['must_count']} must-have)"


def node_load_candidates(run: dict, state: dict) -> tuple[dict, str]:
    wanted = state.get("candidate_ids") or []
    if wanted:
        rows = db.fetch_all(
            "select id from candidates where org_id = %s and id = any(%s)",
            (state["org_id"], wanted),
        )
    else:
        rows = db.fetch_all("select id from candidates where org_id = %s",
                            (state["org_id"],))
    state["candidate_ids"] = [row["id"] for row in rows]
    _set(run["id"], candidates_total=len(state["candidate_ids"]))
    return state, f"{len(state['candidate_ids'])} candidates in the pool"


def node_extract(run: dict, state: dict) -> tuple[dict, str]:
    totals = {"deterministic": 0, "model": 0, "proposed": 0, "rejected": 0}
    done = 0
    for candidate_id in state["candidate_ids"]:
        counted = _ensure_evidence(candidate_id, state["org_id"])
        for key in totals:
            totals[key] += counted.get(key, 0)
        done += 1
        _set(run["id"], candidates_done=done)
    state["extraction"] = totals
    note = f"{totals['deterministic']} new cited claims across {done} candidates"
    if totals["proposed"] or totals["model"]:
        note += (
            f"; the model proposed {totals['proposed']} more, {totals['model']} kept, "
            f"{totals['rejected']} dropped for a quote that did not match the source"
        )
    return state, note


def node_score(run: dict, state: dict) -> tuple[dict, str]:
    ranked = pipeline.score_job(run["job_id"], run["id"], state["candidate_ids"])
    state["scored"] = len(ranked)
    state["top"] = [{"candidate_id": row["candidate_id"], "score": row["score"]}
                    for row in ranked[:3]]
    blocked = sum(1 for row in ranked if row["blocked"])
    return state, f"{len(ranked)} scored, {blocked} flagged for a thin must-have picture"


def node_verify(run: dict, state: dict) -> tuple[dict, str]:
    result = verify.verify_job(run["job_id"], state["candidate_ids"])
    state["flags"] = result["flags"]
    kinds = ", ".join(f"{count} {kind.replace('_', ' ')}"
                      for kind, count in sorted(result["by_kind"].items()))
    return state, f"{result['flags']} claims flagged for review" + (f" ({kinds})" if kinds else "")


def node_explain(run: dict, state: dict) -> tuple[dict, str]:
    client = llm.provider()
    if not client.available:
        return state, "deterministic summaries (no model configured)"
    tokens = 0
    written = 0
    for entry in state.get("top", []):
        bundle = pipeline.candidate_bundle(entry["candidate_id"], run["job_id"])
        payload = {
            "job": state.get("job_title"),
            "candidate": bundle["candidate"]["full_name"],
            "coverage": [
                {"competency": item["name"], "requirement": item["requirement"],
                 "evidence": [row["quote"] for row in item["evidence"][:2]]}
                for item in bundle["competencies"]
            ],
        }
        completion = llm.write_rationale(payload)
        tokens += completion.tokens
        if completion.text:
            db.execute(
                "update candidate_scores set summary = %s where job_id = %s and candidate_id = %s",
                (completion.text.strip()[:1200], run["job_id"], entry["candidate_id"]),
            )
            written += 1
    db.execute("update agent_runs set tokens = tokens + %s where id = %s", (tokens, run["id"]))
    return state, f"{written} model-written rationales, {tokens} tokens"


def node_finalize(run: dict, state: dict) -> tuple[dict, str]:
    _set(run["id"], candidates_done=len(state.get("candidate_ids", [])))
    return state, f"shortlist ready for {state.get('scored', 0)} candidates"


NODE_FNS: dict[str, Callable[[dict, dict], tuple[dict, str]]] = {
    "plan": node_plan,
    "load_candidates": node_load_candidates,
    "extract": node_extract,
    "score": node_score,
    "verify": node_verify,
    "explain": node_explain,
    "finalize": node_finalize,
}


def execute(run_id: str, resume: bool = False) -> dict[str, Any]:
    run = _load_run(run_id)
    state = dict(run["checkpoint"] or {})
    completed = list(state.get("completed", []))
    if not resume:
        state, completed = {}, []
        _set(run_id, status="running", started_at=db.fetch_one("select now() as now")["now"],
             steps=json.dumps([]), node=NODES[0], error=None, candidates_done=0)
    else:
        _set(run_id, status="running", error=None)
    state["completed"] = completed

    for node in NODES:
        if node in completed:
            continue
        started = time.perf_counter()
        attempts = 0
        while True:
            attempts += 1
            try:
                state, note = NODE_FNS[node](run, state)
                break
            except Exception as error:  # noqa: BLE001 - recorded then re-raised
                if attempts >= MAX_ATTEMPTS:
                    db.append_step(run_id, {
                        "node": node, "status": "failed", "attempts": attempts,
                        "ms": int((time.perf_counter() - started) * 1000),
                        "note": f"{type(error).__name__}: {error}",
                    })
                    _set(run_id, status="failed", error=str(error)[:800],
                         finished_at=db.fetch_one("select now() as now")["now"])
                    raise
                time.sleep(0.25 * attempts)
        state.setdefault("completed", []).append(node)
        _set(run_id, checkpoint=json.dumps(state, default=str))
        db.append_step(run_id, {
            "node": node, "status": "succeeded", "attempts": attempts,
            "ms": int((time.perf_counter() - started) * 1000), "note": note,
        })
        if config.PAUSE_AFTER == node:
            _set(run_id, status="paused")
            return {"run_id": run_id, "status": "paused", "after": node}

    _set(run_id, status="succeeded", node=None,
         finished_at=db.fetch_one("select now() as now")["now"])
    return {"run_id": run_id, "status": "succeeded", "state": state}
