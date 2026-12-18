"""Screenshots of the public-demo boundary: sign-in, upload panel, empty state.

Run against the local preview (vite preview on 4173) with the API on 8000, so the
screens are the real app talking to the real API rather than a mock.
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
OUT = Path("/downloads/phone")
OUT.mkdir(parents=True, exist_ok=True)

JOB = "0f5f6bc4-ba07-4365-b8ff-49fc6a22beb7"
CANDIDATE = "ac59bdb0-9a97-4de7-895a-c0e7f9b4fad5"

VIEWPORTS = {
    "desktop": {"width": 1440, "height": 900, "device_scale_factor": 1},
    "phone390": {
        "width": 390,
        "height": 844,
        "device_scale_factor": 3,
        "is_mobile": True,
        "has_touch": True,
    },
}

SIGN_IN_NOTICE = "A public demo on made-up candidates"
UPLOAD_NOTICE = "Made-up resumes only"
EMPTY_NOTICE = "No candidates in view"


def shoot(page, name):
    path = OUT / f"{name}.png"
    page.screenshot(path=str(path), full_page=True)
    print(f"saved {path}")


def main() -> int:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/google-chrome")
        for label, viewport in VIEWPORTS.items():
            context = browser.new_context(
                viewport={"width": viewport["width"], "height": viewport["height"]},
                device_scale_factor=viewport.get("device_scale_factor", 1),
                is_mobile=viewport.get("is_mobile", False),
                has_touch=viewport.get("has_touch", False),
            )
            page = context.new_page()
            errors: list[str] = []
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda err: errors.append(str(err)))

            # 1. the sign-in screen
            page.goto(f"{BASE}/login", wait_until="networkidle")
            page.get_by_text(SIGN_IN_NOTICE).first.wait_for(timeout=15_000)
            shoot(page, f"notice-login-{label}")

            # 2. the resume upload panel
            page.goto(f"{BASE}/requisitions", wait_until="networkidle")
            page.get_by_role("button", name="Bulk upload resumes").click()
            page.get_by_text(UPLOAD_NOTICE).first.wait_for(timeout=15_000)
            shoot(page, f"notice-upload-{label}")

            # 3. the candidates empty state: a filter that matches nobody
            page.goto(f"{BASE}/candidates?job_id=", wait_until="networkidle")
            page.get_by_placeholder("Search candidates").fill("zzzzzz-no-such-person")
            page.get_by_text(EMPTY_NOTICE).first.wait_for(timeout=15_000)
            shoot(page, f"notice-empty-{label}")

            # 4. a signed-out reader must not be offered the erase control
            page.goto(f"{BASE}/candidates/{CANDIDATE}?job_id={JOB}", wait_until="networkidle")
            page.get_by_text("Semantic match").first.wait_for(timeout=20_000)
            erase_buttons = page.get_by_role("button", name="Erase").count()
            print(f"{label}: erase buttons visible to a signed-out reader = {erase_buttons}")
            shoot(page, f"notice-candidate-{label}")

            if errors:
                print(f"{label}: console errors -> {errors}")
            else:
                print(f"{label}: no console errors")
            context.close()
        browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
