"""The agent service writes, and it has no authentication. Hosted, it is closed."""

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
    previous = _env(ATTEST_READ_ONLY="1")
    try:
        blocked = client.post("/ingest", json={"text": RESUME, "filename": "ro.txt"})
        assert blocked.status_code == 403
        assert client.get("/health").json()["read_only"] is True
        assert client.get("/search", params={"q": "kafka", "k": 3}).status_code == 200
    finally:
        _restore(previous)


def test_a_hosted_platform_marker_closes_writes_and_beats_the_opt_out():
    previous = _env(ATTEST_READ_ONLY="0", RENDER="true")
    try:
        assert client.get("/health").json()["read_only"] is True
        blocked = client.post("/ingest", json={"text": RESUME, "filename": "ro.txt"})
        assert blocked.status_code == 403
        assert client.post("/screen", json={"job_id": "00000000-0000-0000-0000-000000000000"}).status_code == 403
    finally:
        _restore(previous)


def test_local_stays_writable():
    previous = _env(ATTEST_READ_ONLY=None, RENDER=None, FLY_APP_NAME=None, K_SERVICE=None)
    try:
        assert client.get("/health").json()["read_only"] is False
    finally:
        _restore(previous)
