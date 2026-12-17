"""Runtime configuration. Everything has a local-dev default so the stack
comes up with no .env file; docker-compose overrides the hosts."""

from __future__ import annotations

import os


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


DATABASE_URL = _env("DATABASE_URL", "postgresql://postgres@127.0.0.1:5432/attest")
ORG_SLUG = _env("ATTEST_ORG_SLUG", "northwind")
RECRUITER_EMAIL = _env("ATTEST_RECRUITER_EMAIL", "asha.rao@northwind.example")
EMBED_MODEL = _env("ATTEST_EMBED_MODEL", "BAAI/bge-small-en-v1.5")
EMBED_DIM = int(_env("ATTEST_EMBED_DIM", "384"))
LLM_PROVIDER = _env("ATTEST_LLM", "none")          # none | openai | anthropic
LLM_MODEL = _env("ATTEST_LLM_MODEL", "gpt-4o-mini")
OPENAI_API_KEY = _env("OPENAI_API_KEY", "")
ANTHROPIC_API_KEY = _env("ANTHROPIC_API_KEY", "")
PAUSE_AFTER = _env("ATTEST_PAUSE_AFTER", "")        # node name, for resumability demos
