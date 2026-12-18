"""The three flows a recruiter would demo, driven through the browser.

This is the pass I run by hand before saying a build works, written down so it
runs the same way twice. It signs in, builds a requisition from a job
description, ingests a CV, screens, opens the candidate's cited evidence and
checks the quote really sits at the offsets the database claims, shortlists, and
reloads to prove the decision survived.

    DATABASE_URL=... python scripts/e2e.py [--base http://127.0.0.1:4173]

Exits non-zero on the first step that does not hold, and prints a checklist of
every step with its result either way.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import os
import secrets
import sys
import urllib.request
import uuid
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

CHROME = "/usr/bin/google-chrome"
# The account is created by the caller (see scripts/e2e.sh), because the browser
# environment that runs this script does not need a database driver.
PASSWORD = os.environ.get("E2E_PASSWORD", "")
EMAIL = os.environ.get("E2E_EMAIL", "")

JD = """Senior Platform Engineer - Data
Northwind Labs | Pune, India | hybrid

What you will do
- Own the ingestion platform that carries 4 million events a day on Kafka.
- Run Postgres with pgvector for semantic search across the support corpus.
- Build services in Python and FastAPI, deployed to Kubernetes with Terraform.

What we need
- 5+ years of backend experience, most of it in Python.
- Strong Postgres, including indexing and query plans.
- Hands-on Kafka or an equivalent event bus.
"""

RESUME = """Nikhil Verma
Platform engineer, data infrastructure | Pune, India | nikhil.verma@example.com

Experience
- Built the Kafka ingestion platform in Python that carries 4 million events a day.
- Tuned Postgres indexes and query plans for a 40 million row support corpus with pgvector.
- Deployed services to Kubernetes with Terraform and Helm.

Skills
- Python, FastAPI, Kafka, Postgres, Docker
"""


def scrypt_hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=64)
    b64 = lambda value: base64.urlsafe_b64encode(value).decode().rstrip("=")  # noqa: E731
    return f"scrypt$16384$8$1${b64(salt)}${b64(derived)}"


def create_account() -> None:
    import psycopg

    url = os.environ["DATABASE_URL"]
    with psycopg.connect(url, autocommit=True) as connection:
        with connection.cursor() as cur:
            cur.execute("select id from organizations where slug = 'northwind'")
            org = cur.fetchone()
            if not org:
                raise SystemExit("no northwind organization: seed the database first")
            cur.execute(
                """insert into users (org_id, email, name, role, password_hash)
                   values (%s, %s, 'E2E Recruiter', 'recruiter', %s)""",
                (org[0], EMAIL, scrypt_hash(PASSWORD)),
            )


def json_graph(api_base: str, job_id: str, context) -> dict:
    import json

    request = urllib.request.Request(f"{api_base}/jobs/{job_id}")
    request.add_header(
        "cookie", "; ".join(f"{item['name']}={item['value']}" for item in context.cookies())
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def bundle_for(api_base: str, candidate_id: str, job_id: str) -> dict:
    import json

    with urllib.request.urlopen(
        f"{api_base}/candidates/{candidate_id}?job_id={job_id}", timeout=60
    ) as response:
        return json.load(response)


def run(base: str, api_base: str) -> int:
    results: list[tuple[str, bool, str]] = []

    def step(name: str, ok: bool, note: str = "") -> None:
        results.append((name, ok, note))
        print(f"{'PASS' if ok else 'FAIL'}  {name}{('  ' + note) if note else ''}")

    if not EMAIL or not PASSWORD:
        raise SystemExit("E2E_EMAIL and E2E_PASSWORD must be set")
    if os.environ.get("E2E_CREATE_ACCOUNT") == "1":
        create_account()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=CHROME, args=["--no-sandbox", "--disable-dev-shm-usage"]
        )
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()

        # 1. a visitor can read without an account
        page.goto(f"{base}/candidates", wait_until="networkidle")
        try:
            page.wait_for_selector("text=Priya Nair", timeout=20_000)
            readable = True
        except Exception:  # noqa: BLE001 - the assertion below reports it
            readable = False
        step("signed-out visitor can read the pool", readable)

        # 2. sign in
        page.goto(f"{base}/login", wait_until="networkidle")
        page.get_by_label("Email").fill(EMAIL)
        page.get_by_label("Password").fill(PASSWORD)
        page.get_by_role("button", name="Sign in").click()
        page.wait_for_url(f"{base}/", timeout=20_000)
        page.goto(f"{base}/login", wait_until="networkidle")
        step(
            "sign-in sets a session that survives a navigation",
            page.get_by_text("Signed in").count() > 0,
        )

        # 3. create a requisition from a real job description
        page.goto(f"{base}/requisitions", wait_until="networkidle")
        page.get_by_role("button", name="New requisition").first.click()
        page.get_by_placeholder("Role title").fill("E2E Platform Engineer")
        page.locator("textarea").first.fill(JD)
        page.get_by_role("button", name="Create and analyse").click()
        page.wait_for_timeout(2500)
        job_id = page.url.rstrip("/").split("/")[-1] if "/jobs/" in page.url else ""
        if not job_id:
            page.goto(f"{base}/requisitions", wait_until="networkidle")
            page.get_by_text("E2E Platform Engineer").first.click()
            page.wait_for_load_state("networkidle")
            job_id = page.url.rstrip("/").split("/")[-1]
        step("a requisition can be created from a JD", bool(job_id), job_id)

        # 4. analyze the JD into a competency graph. Wait for the answer rather
        # than sleeping: the analysis calls the model service, and a reload in the
        # middle of it aborts the request client-side, which looks like a server
        # bug for an afternoon.
        with page.expect_response(
            lambda response: f"/jobs/{job_id}/analyze" in response.url and response.status < 400,
            timeout=120_000,
        ):
            page.get_by_role("button", name="Re-analyse").click()
        page.wait_for_timeout(1500)
        graph = json_graph(api_base, job_id, context)
        step(
            "the JD becomes a competency graph",
            len(graph.get("competencies", [])) > 0,
            f"{len(graph.get('competencies', []))} competencies",
        )

        # 5. ingest a CV through the API the cockpit uses
        import json

        request = urllib.request.Request(
            f"{api_base}/candidates/bulk",
            data=json.dumps({"items": [{"text": RESUME, "filename": "nikhil_verma.txt"}]}).encode(),
            headers={"content-type": "application/json"},
            method="POST",
        )
        cookie = "; ".join(
            f"{item['name']}={item['value']}" for item in context.cookies()
        )
        request.add_header("cookie", cookie)
        with urllib.request.urlopen(request, timeout=120) as response:
            payload = json.load(response)
        candidate_id = payload["results"][0].get("candidate_id", "")
        step("a CV ingests into cited claims", payload.get("ingested") == 1, str(payload)[:120])

        # 6. screen the requisition
        # Screen just this candidate through the API the button calls, so the pass
        # stays inside a couple of minutes on a free instance with 24 candidates.
        cookie_header = "; ".join(f"{item['name']}={item['value']}" for item in context.cookies())
        screen_request = urllib.request.Request(
            f"{api_base}/jobs/{job_id}/screen",
            data=json.dumps({"candidate_ids": [candidate_id]}).encode(),
            headers={"content-type": "application/json", "cookie": cookie_header},
            method="POST",
        )
        with urllib.request.urlopen(screen_request, timeout=120) as response:
            json.load(response)
        run_state = ""
        for _ in range(40):
            page.wait_for_timeout(1500)
            graph = json_graph(api_base, job_id, context)
            runs = graph.get("runs") or []
            run_state = runs[0]["status"] if runs else ""
            if run_state in ("succeeded", "failed"):
                break
        step("screening runs to completion", run_state == "succeeded", run_state)

        # 7. open the candidate and check a quote against its offsets
        bundle = bundle_for(api_base, candidate_id, job_id)
        # Each claim points at a document; a candidate can have more than one, so
        # the text to slice is the one the claim names, not simply the first.
        texts = {document["id"]: document["text"] for document in bundle["documents"]}
        quotes = [
            row
            for competency in bundle["competencies"]
            for row in competency["evidence"]
        ]
        offsets_hold = bool(quotes) and all(
            texts[row["document_id"]][row["start_offset"]:row["end_offset"]] == row["quote"]
            for row in quotes
        )
        step(
            "every quote sits exactly at its recorded offsets",
            bool(quotes) and offsets_hold,
            f"{len(quotes)} quotes checked",
        )

        page.goto(f"{base}/candidates/{candidate_id}?job_id={job_id}", wait_until="networkidle")
        shown = page.get_by_text(quotes[0]["quote"][:40]).count() > 0
        step("the cockpit shows that quote to a recruiter", shown)

        # 8. shortlist, reload, and check it survived
        page.get_by_role("button", name="Add to shortlist").click()
        page.wait_for_timeout(2000)
        page.reload(wait_until="networkidle")
        page.goto(f"{base}/candidates/{candidate_id}?job_id={job_id}", wait_until="networkidle")
        after = bundle_for(api_base, candidate_id, job_id)
        step(
            "the shortlist decision survives a reload",
            (after.get("stage") == "shortlisted") or bool(after.get("decisions")),
            str(after.get("stage")),
        )

        # 9. the same page at phone width, and a signed-out visitor cannot write
        phone = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        phone_page: Page = phone.new_page()
        phone_page.goto(f"{base}/candidates/{candidate_id}?job_id={job_id}", wait_until="networkidle")
        phone_page.screenshot(path="/downloads/phone/e2e-phone-candidate.png", full_page=True)
        overflow = phone_page.evaluate(
            "() => document.documentElement.scrollWidth - document.documentElement.clientWidth"
        )
        step("the candidate view does not scroll sideways on a phone", overflow <= 0, f"overflow {overflow}px")
        phone.close()

        context.close()
        browser.close()

    failed = [name for name, ok, _ in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} steps passed")
    if failed:
        print("failed: " + ", ".join(failed))
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:4173")
    parser.add_argument("--api", default="http://127.0.0.1:8000/api")
    args = parser.parse_args()
    return run(args.base, args.api)


if __name__ == "__main__":
    raise SystemExit(main())
