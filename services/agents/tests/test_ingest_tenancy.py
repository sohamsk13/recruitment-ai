"""Two organisations may hold the same person.

candidates.email used to be unique across the whole database, so the ingest's
upsert matched the first organisation's row: the second organisation got a 201
naming a candidate that was not theirs, its own pool stayed empty, and its
screening run scored nobody. The address is unique inside an organisation now,
and a second upload of the same address inside one organisation is a conflict
the caller is told about rather than a silent merge of two people.
"""

from __future__ import annotations

import uuid

import pytest

from app import db, pipeline
from app.pipeline import ConflictError

RESUME = """Priya Nair
Backend Engineer | Pune, India
{email} | +91 98765 43210

SUMMARY
Backend engineer with 5 years building payment systems in Java.

EXPERIENCE
Senior Software Engineer, Razorpay (Jun 2022 - Present)
- Designed and shipped a ledger service in Java 17 and Spring Boot handling 4k TPS.
- Led migration from RabbitMQ to Kafka for settlement events, cutting latency 40%.
- Owned PostgreSQL schema design and query tuning for the ledger.
- Ran services on Docker and Kubernetes in AWS.
"""


@pytest.fixture()
def two_orgs():
    made = []
    for _ in range(2):
        slug = f"ingest-{uuid.uuid4().hex[:8]}"
        row = db.fetch_one(
            "insert into organizations (name, slug) values (%s, %s) returning id, slug",
            ("Ingest Test", slug),
        )
        made.append(row)
    yield made
    for row in made:
        db.execute("delete from organizations where id = %s", (row["id"],))


def test_the_same_address_in_two_organisations_makes_two_candidates(two_orgs):
    email = f"shared-{uuid.uuid4().hex[:8]}@example.test"
    first, second = two_orgs

    a = pipeline.ingest_candidate({"text": RESUME.format(email=email), "org_slug": first["slug"]})
    b = pipeline.ingest_candidate({
        "text": RESUME.format(email=email).replace("Priya Nair", "Priya Nair Rao"),
        "org_slug": second["slug"],
    })

    assert a["candidate_id"] != b["candidate_id"]
    owner_a = db.fetch_one("select org_id from candidates where id = %s", (a["candidate_id"],))
    owner_b = db.fetch_one("select org_id from candidates where id = %s", (b["candidate_id"],))
    assert str(owner_a["org_id"]) == str(first["id"])
    assert str(owner_b["org_id"]) == str(second["id"])


def test_a_second_upload_of_the_same_person_in_one_organisation_is_a_conflict(two_orgs):
    email = f"duplicate-{uuid.uuid4().hex[:8]}@example.test"
    org = two_orgs[0]
    pipeline.ingest_candidate({"text": RESUME.format(email=email), "org_slug": org["slug"]})

    with pytest.raises(ConflictError) as caught:
        pipeline.ingest_candidate({
            "text": RESUME.format(email=email).replace("5 years", "6 years"),
            "org_slug": org["slug"],
        })
    assert email in str(caught.value)
    # And nothing was written by the refused attempt.
    count = db.fetch_one(
        "select count(*) as n from candidates where org_id = %s and lower(email) = lower(%s)",
        (org["id"], email),
    )
    assert count["n"] == 1


def test_the_very_same_document_is_still_a_harmless_no_op(two_orgs):
    email = f"repeat-{uuid.uuid4().hex[:8]}@example.test"
    org = two_orgs[0]
    text = RESUME.format(email=email)
    first = pipeline.ingest_candidate({"text": text, "org_slug": org["slug"]})
    again = pipeline.ingest_candidate({"text": text, "org_slug": org["slug"]})
    assert again["duplicate"] is True
    assert again["candidate_id"] == first["candidate_id"]
    assert again["evidence_count"] == 0
