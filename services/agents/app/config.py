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
# The model layer. ATTEST_LLM=none keeps everything deterministic; groq, openai
# and anthropic are the three wire formats this service speaks. Whatever the
# model proposes still has to pass the citation gate in llm.py, and a provider
# that errors or rate-limits degrades to the deterministic path instead of
# failing the request.
LLM_PROVIDER = _env("ATTEST_LLM", "none").strip().lower()   # none | groq | openai | anthropic
LLM_MODEL = _env("ATTEST_LLM_MODEL", "")
LLM_TIMEOUT = float(_env("ATTEST_LLM_TIMEOUT", "45"))
GROQ_API_KEY = _env("GROQ_API_KEY", "")
GROQ_BASE_URL = _env("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
OPENAI_API_KEY = _env("OPENAI_API_KEY", "")
ANTHROPIC_API_KEY = _env("ANTHROPIC_API_KEY", "")
DEFAULT_MODELS = {
    # The llama models on Groq are enterprise-only on a free key: they answer 404
    # "does not exist or you do not have access to it". gpt-oss-120b is the
    # production model a free key can actually call.
    "groq": "openai/gpt-oss-120b",
    "openai": "gpt-4o-mini",
    "anthropic": "claude-3-5-haiku-latest",
}
PAUSE_AFTER = _env("ATTEST_PAUSE_AFTER", "")        # node name, for resumability demos
