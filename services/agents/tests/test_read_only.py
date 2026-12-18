"""The agent service has no accounts of its own.

Two rules keep it honest: an instance with ATTEST_READ_ONLY=1 refuses every
write (the public demo), and an instance with a service token accepts writes
only from the API that holds it, so its own public hostname is not a way around
the recruiter's sign-in.
"""

import os

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import RESUME

client = TestClient(app)


def _env(**values):
    previous = {key: os.environ.get(key) for key in values}
    for key, value in values.items():
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value
    return previous


def _restore(previous):
    for key, value in previous.items():
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value


def test_flag_closes_every_write_and_keeps_reads():
    previous = _env(ATTEST_READ_ONLY="1", ATTEST_SERVICE_TOKEN=None)
    try:
        blocked = client.post("/ingest", json={"text": RESUME, "filename": "ro.txt"})
        assert blocked.status_code == 403
        assert blocked.json()["mode"] == "demo"
        assert client.get("/health").json()["read_only"] is True
        assert client.get("/search", params={"q": "kafka", "k": 3}).status_code == 200
    finally:
        _restore(previous)


def test_an_unset_flag_on_a_hosted_platform_is_a_demo():
    previous = _env(ATTEST_READ_ONLY=None, RENDER="true", ATTEST_SERVICE_TOKEN=None)
    try:
        assert client.get("/health").json()["read_only"] is True
        blocked = client.post("/ingest", json={"text": RESUME, "filename": "ro.txt"})
        assert blocked.status_code == 403
        assert client.post("/screen", json={"job_id": "00000000-0000-0000-0000-000000000000"}).status_code == 403
    finally:
        _restore(previous)


def test_local_stays_writable():
    previous = _env(ATTEST_READ_ONLY=None, RENDER=None, FLY_APP_NAME=None, K_SERVICE=None,
                    ATTEST_SERVICE_TOKEN=None)
    try:
        assert client.get("/health").json()["read_only"] is False
    finally:
        _restore(previous)


def test_an_explicit_opt_out_opens_writes_behind_the_api():
    previous = _env(ATTEST_READ_ONLY="0", RENDER="true", ATTEST_SERVICE_TOKEN=None)
    try:
        body = client.get("/health").json()
        assert body["read_only"] is False
        assert body["service_token_required"] is False
    finally:
        _restore(previous)


def test_a_service_token_keeps_the_public_hostname_shut():
    previous = _env(ATTEST_READ_ONLY="0", RENDER="true", ATTEST_SERVICE_TOKEN="s3cret")
    try:
        body = client.get("/health").json()
        assert body["service_token_required"] is True
        anonymous = client.post("/ingest", json={"text": RESUME, "filename": "tok.txt"})
        assert anonymous.status_code == 403
        assert anonymous.json()["mode"] == "service_token"
        # reads stay open: the cockpit's own API does them, and they leak nothing
        assert client.get("/search", params={"q": "kafka", "k": 3}).status_code == 200
    finally:
        _restore(previous)
