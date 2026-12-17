"""Offline evaluation: precision@5 of the ranking against hand-labelled
expected shortlists. This is the number that separates a demo from a system
you can tune."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "agents"))
sys.path.insert(0, str(ROOT))

from app import db, pipeline  # noqa: E402
from seed.jobs import GOLDEN  # noqa: E402


def main() -> int:
    print(f"{'requisition':48s} {'p@5':>6s}  {'rank':>4s}  top five")
    failures = 0
    for title, expected in GOLDEN.items():
        job = db.fetch_one("select id from jobs where title = %s", (title,))
        if not job:
            print(f"{title:48s}  (not seeded)")
            failures += 1
            continue
        ranked = pipeline.compute_scores(job["id"])
        names = [row["candidate_id"] for row in ranked]
        people = {
            row["id"]: row["full_name"]
            for row in db.fetch_all("select id, full_name from candidates")
        }
        seen: list[str] = []
        for candidate_id in names:
            name = people[candidate_id]
            if name not in seen:
                seen.append(name)
            if len(seen) == 5:
                break
        top5 = seen
        hits = [name for name in top5 if name in expected]
        precision = len(hits) / 5
        print(f"{title:48s} {precision:6.2f}  {len(ranked):4d}  {', '.join(top5)}")
        missing = [name for name in expected if name not in top5]
        if missing:
            print(f"{'':48s}         missed: {', '.join(missing)}")
        if precision < 0.6:
            failures += 1
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
