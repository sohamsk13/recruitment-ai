"""Phone and desktop screenshots of the live cockpit build.

Run against the local preview (vite preview on 4173) with the API on 8000, so the
screens are the real app talking to the real API rather than a mock.
"""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
OUT = Path("/downloads/phone")
OUT.mkdir(parents=True, exist_ok=True)

VIEWPORTS = {
    "phone390": {"width": 390, "height": 844, "device_scale_factor": 2, "is_mobile": True, "has_touch": True},
    "phone360": {"width": 360, "height": 800, "device_scale_factor": 2, "is_mobile": True, "has_touch": True},
    "desktop": {"width": 1440, "height": 900, "device_scale_factor": 1},
}

PAGES = [
    ("dashboard", "/"),
    ("requisitions", "/requisitions"),
    ("candidates", "/candidates"),
    ("login", "/login"),
]


def main() -> int:
    job_id = sys.argv[1] if len(sys.argv) > 1 else ""
    candidate_id = sys.argv[2] if len(sys.argv) > 2 else ""
    pages = list(PAGES)
    if job_id:
        pages.insert(1, ("job", f"/jobs/{job_id}"))
        pages.append(("triage", f"/jobs/{job_id}/triage"))
    if job_id and candidate_id:
        pages.append(("candidate", f"/candidates/{candidate_id}?job_id={job_id}"))

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path="/usr/bin/google-chrome",
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        for name, viewport in VIEWPORTS.items():
            context = browser.new_context(
                viewport={"width": viewport["width"], "height": viewport["height"]},
                device_scale_factor=viewport.get("device_scale_factor", 1),
                is_mobile=viewport.get("is_mobile", False),
                has_touch=viewport.get("has_touch", False),
            )
            page = context.new_page()
            for label, path in pages:
                page.goto(f"{BASE}{path}", wait_until="networkidle")
                page.wait_for_timeout(700)
                target = OUT / f"{name}-{label}.png"
                page.screenshot(path=str(target), full_page=True)
                print(f"{target} {page.viewport_size}")
            context.close()
        browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
