"""The product's central promise, tested at the storage layer."""

import uuid

import pytest

from app import db, pipeline
from tests.conftest import RESUME


def _document_id(candidate_id: str) -> str:
    row = db.fetch_one("select id from documents where candidate_id = %s", (candidate_id,))
    return row["id"]


def test_ingest_stores_only_verbatim_citations(org):
    result = pipeline.ingest_candidate({"text": RESUME, "filename": "t.txt",
                                        "email": f"guard-{uuid.uuid4().hex[:6]}@example.com"})
    rows = db.fetch_all("select quote, start_offset, end_offset from evidence where candidate_id = %s",
                        (result["candidate_id"],))
    assert rows
    for row in rows:
        assert RESUME[row["start_offset"]:row["end_offset"]] == row["quote"]
    assert db.fetch_one("select count(*) as n from v_evidence_integrity")["n"] == 0


def test_guard_rejects_a_fabricated_quote(org):
    result = pipeline.ingest_candidate({"text": RESUME, "filename": "t.txt",
                                        "email": f"guard-{uuid.uuid4().hex[:6]}@example.com"})
    document_id = _document_id(result["candidate_id"])
    with pytest.raises(Exception) as error:
        db.execute(
            """insert into evidence (org_id, candidate_id, document_id, slug, quote,
                                     start_offset, end_offset, strength, confidence)
               values (%s, %s, %s, 'made-up', %s, %s, %s, 'production', 0.9)""",
            (org, result["candidate_id"], document_id, "Led the Mars migration",
             0, len("Led the Mars migration")),
        )
    assert "citation mismatch" in str(error.value)


def test_guard_rejects_offsets_that_do_not_match_the_quote(org):
    result = pipeline.ingest_candidate({"text": RESUME, "filename": "t.txt",
                                        "email": f"guard-{uuid.uuid4().hex[:6]}@example.com"})
    document_id = _document_id(result["candidate_id"])
    quote = RESUME[10:40]
    with pytest.raises(Exception):
        db.execute(
            """insert into evidence (org_id, candidate_id, document_id, slug, quote,
                                     start_offset, end_offset, strength, confidence)
               values (%s, %s, %s, 'offset-test', %s, 0, %s, 'mention', 0.5)""",
            (org, result["candidate_id"], document_id, quote, len(quote)),
        )
