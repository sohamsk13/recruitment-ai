"""The phone pass: real device profile, touch, taps only.

Width alone proves nothing: the drawer bug that made the dashboard look broken on
a phone only appeared when a tap had to reach a link inside the menu.

    E2E_EMAIL=... E2E_PASSWORD=... ONLY=390 python scripts/phone_e2e.py
"""
import json, os, urllib.request
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "https://recruitment-ai-web-5umy.onrender.com")
API = os.environ.get("API", "https://attest-api-sche.onrender.com/api")
EMAIL, PW = os.environ["E2E_EMAIL"], os.environ["E2E_PASSWORD"]
JD = ("Senior Platform Engineer - Data. Northwind Labs, Pune, hybrid. You will own the Kafka ingestion "
      "platform carrying 4 million events a day, run Postgres with pgvector, and build FastAPI services "
      "on Kubernetes with Terraform. Five years of backend experience required.")
results = []
def step(name, ok, note=""):
    results.append((name, ok, note)); print(("PASS  " if ok else "FAIL  ") + name + ("  " + str(note) if note else ""), flush=True)

def api(path, method="GET", body=None, token=""):
    req = urllib.request.Request(API + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json", **({"authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read() or b"{}")

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    only = os.environ.get("ONLY", "")
    combos = (("390", "iPhone 12"), ("360", "Pixel 5"))
    for label, device in [c for c in combos if not only or c[0] == only]:
        d = dict(p.devices[device]); d["device_scale_factor"] = 3
        if label == "360":
            d["viewport"] = {"width": 360, "height": 800}
        ctx = browser.new_context(**d)
        page = ctx.new_page()
        problems = []
        page.on("pageerror", lambda e: problems.append(f"pageerror {e}"))
        page.on("response", lambda r: problems.append(f"HTTP {r.status} {r.url}") if r.status >= 400 else None)

        page.goto(BASE + "/", wait_until="domcontentloaded"); page.wait_for_timeout(3500)
        step(f"{label}: cold load shows the dashboard", page.get_by_text("Recruiter dashboard").count() > 0)

        page.get_by_role("button", name="Open navigation").tap(); page.wait_for_timeout(700)
        page.get_by_role("dialog").get_by_role("link", name="Requisitions").tap(); page.wait_for_timeout(2000)
        step(f"{label}: menu tap reaches Requisitions", "/requisitions" in page.url)

        page.get_by_role("button", name="Open navigation").tap(); page.wait_for_timeout(700)
        page.get_by_role("dialog").get_by_role("link", name="Dashboard").tap(); page.wait_for_timeout(2000)
        step(f"{label}: menu tap returns to the dashboard", page.get_by_text("Recruiter dashboard").count() > 0)

        page.goto(BASE + "/login", wait_until="domcontentloaded"); page.wait_for_timeout(1500)
        page.get_by_label("Email").fill(EMAIL); page.get_by_label("Password").fill(PW)
        page.get_by_role("button", name="Sign in").tap(); page.wait_for_timeout(4000)
        step(f"{label}: sign-in lands on the dashboard", page.get_by_text("Recruiter dashboard").count() > 0, page.url.replace(BASE, ""))

        token = page.evaluate("() => sessionStorage.getItem('attest.session')") or ""
        page.goto(BASE + "/requisitions", wait_until="domcontentloaded"); page.wait_for_timeout(1500)
        page.get_by_role("button", name="New requisition").first.tap(); page.wait_for_timeout(600)
        page.get_by_placeholder("Role title").fill(f"Phone {label} Platform Engineer")
        page.locator("textarea").first.fill(JD)
        with page.expect_response(lambda r: "/api/jobs" in r.url and r.request.method == "POST", timeout=60000) as info:
            page.get_by_role("button", name="Create and analyse").tap()
        created = json.loads(info.value.text()); job_id = created.get("id", "")
        step(f"{label}: requisition created by tapping", bool(job_id), f"HTTP {info.value.status}")

        graph = {}
        for _ in range(20):
            page.wait_for_timeout(2000); graph = api(f"/jobs/{job_id}", token=token)
            if graph.get("competencies"): break
        step(f"{label}: competency graph built", len(graph.get("competencies", [])) > 0, f"{len(graph.get('competencies', []))}")

        page.goto(BASE + f"/jobs/{job_id}", wait_until="domcontentloaded"); page.wait_for_timeout(2000)
        with page.expect_response(lambda r: "/screen" in r.url and r.request.method == "POST", timeout=90000) as scr:
            page.get_by_role("button", name="Run screening").tap()
        state = ""
        for _ in range(25):
            page.wait_for_timeout(2000)
            runs = api(f"/jobs/{job_id}", token=token).get("runs") or []
            state = runs[0]["status"] if runs else ""
            if state in ("succeeded", "failed"): break
        step(f"{label}: screening run from a phone", state == "succeeded", state)

        page.screenshot(path=f"/downloads/phone/after-{label}-job.png", full_page=True)
        cand = ""
        for _ in range(10):
            page.wait_for_timeout(1500)
            ranked = api(f"/jobs/{job_id}/ranked", token=token)
            if ranked:
                cand = ranked[0]["candidate_id"]; break
        if cand:
            page.goto(f"{BASE}/candidates/{cand}?job_id={job_id}", wait_until="domcontentloaded"); page.wait_for_timeout(2500)
            try:
                page.get_by_role("button", name="Add to shortlist").tap(); page.wait_for_timeout(2000)
                bundle = api(f"/candidates/{cand}?job_id={job_id}", token=token)
                step(f"{label}: shortlisted by tapping", (bundle.get("stage") == "shortlisted") or bool(bundle.get("decisions")), str(bundle.get("stage")))
            except Exception as e:
                step(f"{label}: shortlisted by tapping", False, type(e).__name__)
            page.screenshot(path=f"/downloads/phone/after-{label}-candidate.png", full_page=True)
        page.goto(BASE + "/", wait_until="domcontentloaded"); page.wait_for_timeout(2500)
        page.screenshot(path=f"/downloads/phone/after-{label}-dashboard.png", full_page=True)
        page.get_by_role("button", name="Open navigation").tap(); page.wait_for_timeout(700)
        page.screenshot(path=f"/downloads/phone/after-{label}-menu.png", full_page=True)
        step(f"{label}: no console or network errors", not problems, "; ".join(problems[:3]))
        ctx.close()
    browser.close()

failed = [n for n, ok, _ in results if not ok]
print(f"\n{len(results)-len(failed)}/{len(results)} steps passed", flush=True)
if failed: print("failed: " + ", ".join(failed), flush=True)
