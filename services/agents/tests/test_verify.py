"""Verification agent: it flags, it never convicts."""

import uuid

from app import pipeline, verify
from tests.conftest import RESUME


def _ingest(org, text=RESUME):
    return pipeline.ingest_candidate({
        "text": text,
        "filename": "verify.txt",
        "email": f"verify-{uuid.uuid4().hex[:6]}@example.com",
    })


def test_clean_resume_has_no_years_mismatch(org):
    result = _ingest(org)
    flags = verify.verify_candidate(result["candidate_id"])
    assert not any(flag["kind"] == "years_mismatch" for flag in flags)


def test_stated_years_that_disagree_with_dates_are_flagged(org):
    text = RESUME.replace("5 years building payment systems", "12 years building payment systems")
    result = _ingest(org, text)
    flags = verify.verify_candidate(result["candidate_id"])
    mismatch = [flag for flag in flags if flag["kind"] == "years_mismatch"]
    assert mismatch
    assert text[mismatch[0]["start_offset"]:mismatch[0]["end_offset"]].strip()
    assert "12 years" in mismatch[0]["summary"]


def test_a_skill_only_in_the_skills_list_is_flagged(org):
    text = RESUME.replace(
        "- Built REST APIs in Java and Spring Boot for card issuance.",
        "- Built APIs for card issuance.",
    ).replace("Kafka, PostgreSQL", "Kafka, PostgreSQL, Terraform")
    result = _ingest(org, text)
    flags = verify.verify_candidate(result["candidate_id"])
    assert any(flag["kind"] == "declared_only" for flag in flags)


def test_overlapping_roles_are_flagged(org):
    text = RESUME.replace("Jul 2020 - May 2022", "Jul 2021 - May 2023")
    result = _ingest(org, text)
    flags = verify.verify_candidate(result["candidate_id"])
    assert any(flag["kind"] == "overlapping_roles" for flag in flags)


def test_flags_are_persisted_and_idempotent(org):
    result = _ingest(org)
    first = verify.store_flags(result["candidate_id"], org, None)
    second = verify.store_flags(result["candidate_id"], org, None)
    assert first == second
