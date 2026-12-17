"""Test fixtures. Tests that touch Postgres create their own organisation and
clean up after themselves, so the demo data is never mutated."""

from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import db  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def leave_the_demo_data_alone():
    """Ingest tests write real candidates. Without this the demo database grows a
    few resumes on every test run, and the seed check then fails for a reason
    nobody expects."""
    started = db.fetch_one("select now() as ts")["ts"]
    yield
    db.execute("delete from candidates where created_at >= %s", (started,))
    db.execute(
        """delete from audit_log
           where created_at >= %s and entity_type = 'candidate'
             and entity_id not in (select id from candidates)""",
        (started,),
    )


@pytest.fixture()
def org() -> str:
    slug = f"test-{uuid.uuid4().hex[:8]}"
    row = db.fetch_one(
        "insert into organizations (name, slug) values (%s, %s) returning id",
        ("Test Org", slug),
    )
    yield row["id"]
    with db.cursor() as cur:
        cur.execute("delete from organizations where id = %s", (row["id"],))


RESUME = """Priya Nair
Backend Engineer | Pune, India
priya.nair@example.com | +91 98765 43210

SUMMARY
Backend engineer with 5 years building payment systems in Java.

EXPERIENCE
Senior Software Engineer, Razorpay (Jun 2022 - Present)
- Designed and shipped a ledger service in Java 17 and Spring Boot handling 4k TPS.
- Led migration from RabbitMQ to Kafka for settlement events, cutting latency 40%.
- Owned PostgreSQL schema design and query tuning for the ledger.
- Ran services on Docker and Kubernetes in AWS.

Software Engineer, Zeta (Jul 2020 - May 2022)
- Built REST APIs in Java and Spring Boot for card issuance.

PROJECTS
- Built an internal RAG assistant with LangChain and pgvector over runbooks.

EDUCATION
B.E. Computer Engineering, COEP Pune, 2020

SKILLS
Java, Spring Boot, Kafka, PostgreSQL, Docker, Kubernetes, AWS, Python
"""


@pytest.fixture()
def resume_text() -> str:
    return RESUME
