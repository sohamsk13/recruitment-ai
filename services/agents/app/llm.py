"""Optional LLM layer.

The platform runs end to end without a model key: extraction, scoring and
ranking are deterministic. When a key is configured the model is used for two
narrow jobs, and both are gated: anything it returns without a quote that
exists verbatim in the source document is dropped and counted. The model can
never add a claim the documents do not contain."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from . import config
from .skills import SKILLS, category_of, skill_name
from .textspan import confidence_for, section_at, split_sections, strength_for


@dataclass
class Completion:
    data: dict[str, Any] | None
    text: str | None
    tokens: int = 0
    provider: str = "none"


class NullProvider:
    name = "deterministic"
    available = False

    def complete_json(self, system: str, user: str) -> Completion:
        return Completion(None, None, 0, self.name)

    def complete_text(self, system: str, user: str) -> Completion:
        return Completion(None, None, 0, self.name)


class OpenAICompatibleProvider:
    """Groq, OpenAI and anything else that speaks /chat/completions."""

    name = "openai"
    base_url = "https://api.openai.com/v1"

    def __init__(self, api_key: str, model: str, base_url: str | None = None) -> None:
        self.api_key = api_key
        self.model = model
        self.available = True
        if base_url:
            self.base_url = base_url.rstrip("/")

    # A rate limit or a five-hundred is the provider saying "not now", not "no".
    # Retrying those twice turns a lost model pass into a slow one; retrying a
    # bad key or a bad request would only waste the caller's time, so those are
    # never retried.
    RETRY_STATUS = frozenset({408, 429, 500, 502, 503, 504})
    ATTEMPTS = 3
    BACKOFF_SECONDS = (0.5, 1.5)

    @classmethod
    def _pause_for(cls, response: "httpx.Response", attempt: int) -> float:
        """Respect a Retry-After the provider sent, within a few seconds."""
        header = response.headers.get("retry-after", "").strip()
        if header.isdigit():
            return min(float(header), 5.0)
        return cls.BACKOFF_SECONDS[min(attempt, len(cls.BACKOFF_SECONDS) - 1)]

    def _post(self, system: str, user: str, json_mode: bool) -> Completion:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": user}],
            "temperature": 0,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        body: dict[str, Any] = {}
        for attempt in range(self.ATTEMPTS):
            try:
                with httpx.Client(timeout=config.LLM_TIMEOUT) as client:
                    response = client.post(
                        f"{self.base_url}/chat/completions",
                        headers={"Authorization": f"Bearer {self.api_key}"},
                        json=payload,
                    )
                if response.status_code in self.RETRY_STATUS and attempt < self.ATTEMPTS - 1:
                    time.sleep(self._pause_for(response, attempt))
                    continue
                response.raise_for_status()
                body = response.json()
                break
            except (httpx.ConnectError, httpx.ConnectTimeout):
                # The provider never took the request, so a retry is cheap. A read
                # timeout is not: retrying it would spend three times the
                # configured 45s before the deterministic path even started.
                if attempt == self.ATTEMPTS - 1:
                    raise
                time.sleep(self.BACKOFF_SECONDS[min(attempt, len(self.BACKOFF_SECONDS) - 1)])
        content = body["choices"][0]["message"]["content"]
        tokens = int(body.get("usage", {}).get("total_tokens", 0))
        if json_mode:
            try:
                return Completion(json.loads(content), None, tokens, self.name)
            except json.JSONDecodeError:
                return Completion(None, None, tokens, self.name)
        return Completion(None, content, tokens, self.name)

    def complete_json(self, system: str, user: str) -> Completion:
        return self._post(system, user, True)

    def complete_text(self, system: str, user: str) -> Completion:
        return self._post(system, user, False)


class OpenAIProvider(OpenAICompatibleProvider):
    name = "openai"


class GroqProvider(OpenAICompatibleProvider):
    name = "groq"
    base_url = config.GROQ_BASE_URL


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model
        self.available = True

    def _post(self, system: str, user: str) -> Completion:
        with httpx.Client(timeout=60) as client:
            response = client.post(
                "https://api.anthropic.com/v1/messages",
                headers={"x-api-key": self.api_key, "anthropic-version": "2023-06-01"},
                json={
                    "model": self.model,
                    "max_tokens": 1200,
                    "system": system,
                    "messages": [{"role": "user", "content": user}],
                },
            )
            response.raise_for_status()
            body = response.json()
        text = "".join(part.get("text", "") for part in body.get("content", []))
        tokens = int(body.get("usage", {}).get("input_tokens", 0)) + int(
            body.get("usage", {}).get("output_tokens", 0)
        )
        return Completion(None, text, tokens, self.name)

    def complete_json(self, system: str, user: str) -> Completion:
        completion = self._post(system, user + "\n\nReply with JSON only.")
        if not completion.text:
            return completion
        try:
            completion.data = json.loads(completion.text.strip().strip("`").removeprefix("json"))
        except json.JSONDecodeError:
            completion.data = None
        return completion

    def complete_text(self, system: str, user: str) -> Completion:
        return self._post(system, user)


def _model_for(provider_name: str) -> str:
    return config.LLM_MODEL or config.DEFAULT_MODELS.get(provider_name, "")


def provider():
    if config.LLM_PROVIDER == "groq" and config.GROQ_API_KEY:
        return GroqProvider(config.GROQ_API_KEY, _model_for("groq"))
    if config.LLM_PROVIDER == "openai" and config.OPENAI_API_KEY:
        return OpenAIProvider(config.OPENAI_API_KEY, _model_for("openai"))
    if config.LLM_PROVIDER == "anthropic" and config.ANTHROPIC_API_KEY:
        return AnthropicProvider(config.ANTHROPIC_API_KEY, _model_for("anthropic"))
    return NullProvider()


def describe() -> dict[str, Any]:
    """What the model layer is doing, for /health and the cockpit's badges."""
    client = provider()
    return {
        "provider": client.name,
        "model": getattr(client, "model", None),
        "available": bool(client.available),
        "fallback": "deterministic",
    }


@dataclass
class GateReport:
    proposed: int = 0
    accepted: int = 0
    rejected: int = 0
    tokens: int = 0
    reasons: list[str] = field(default_factory=list)


def _failure_reason(error: Exception) -> str:
    """Say what the provider actually answered.

    "HTTPStatusError" on its own sent me looking in the wrong place once: the
    status and the provider's own message are what separate a bad key from a
    decommissioned model from a rate limit."""
    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None)
    detail = ""
    if response is not None:
        try:
            body = response.json()
            detail = str(body.get("error", {}).get("message") or body.get("message") or "")[:200]
        except Exception:  # noqa: BLE001 - the body may not be JSON
            detail = (getattr(response, "text", "") or "")[:200]
    name = type(error).__name__
    if status:
        return f"provider unavailable: {name} {status} {detail}".strip()
    return f"provider unavailable: {name} {detail}".strip()


def _span_of(document: str, quote: str) -> tuple[int, int] | None:
    index = document.find(quote)
    if index < 0 or not quote.strip():
        return None
    return index, index + len(quote)


def propose_competencies(document: str, existing: list[str]) -> tuple[list[dict], GateReport]:
    """Ask the model for competencies it thinks the JD implies, then keep only
    those whose quote exists verbatim in the JD."""
    report = GateReport()
    client = provider()
    if not client.available:
        return [], report
    known = ", ".join(sorted(SKILLS))
    try:
        completion = client.complete_json(
            "You extract hiring requirements from job descriptions. Reply with JSON "
            '{"competencies":[{"slug":"...","requirement":"must|nice","weight":1-5,'
            '"quote":"<verbatim substring of the JD>"}]}. Use slugs from the known list '
            "when one fits; invent a lower-case-hyphenated slug otherwise. The quote must "
            "be copied character for character from the JD.",
            f"Known skill slugs: {known}\n\nAlready detected: {', '.join(existing)}"
            f"\n\nJD:\n{document}",
        )
    except Exception as error:  # noqa: BLE001 - a rate limit must not fail the request
        report.reasons.append(_failure_reason(error))
        return [], report
    report.tokens += completion.tokens
    if not completion.data:
        return [], report
    accepted: list[dict] = []
    for item in completion.data.get("competencies", []) or []:
        report.proposed += 1
        slug = str(item.get("slug", "")).strip().lower().replace(" ", "-")
        quote = str(item.get("quote", ""))
        if not slug:
            report.rejected += 1
            report.reasons.append("missing slug")
            continue
        span = _span_of(document, quote)
        if span is None:
            report.rejected += 1
            report.reasons.append(f"uncited: {slug}")
            continue
        requirement = "nice" if item.get("requirement") == "nice" else "must"
        weight = max(0.5, min(5.0, float(item.get("weight", 2) or 2)))
        accepted.append({
            "slug": slug,
            "name": skill_name(slug),
            "category": category_of(slug),
            "requirement": requirement,
            "weight": round(weight, 2),
            "rationale": "Proposed by the model and verified against the JD text.",
            "jd_quote": quote,
            "jd_start": span[0],
            "jd_end": span[1],
        })
        report.accepted += 1
    return accepted, report


def write_rationale(bundle: dict[str, Any]) -> Completion:
    client = provider()
    if not client.available:
        return Completion(None, None, 0, client.name)
    try:
        return client.complete_text(
            "You write two sentences for a recruiter summarising a candidate's "
            "evidence against a job. Only use facts present in the JSON. Never invent "
            "a skill, employer or number. If evidence is missing, say so plainly.",
            json.dumps(bundle)[:6000],
        )
    except Exception:  # noqa: BLE001 - the deterministic summary stands
        return Completion(None, None, 0, client.name)


def propose_claims(document: str, known_slugs: list[str],
                   already: list[str]) -> tuple[list[dict], GateReport]:
    """Ask the model which skills this resume evidences, with a quote for each.

    Every proposal is checked against the document before it becomes a claim: the
    quote has to appear verbatim, and the offsets are recomputed from the document
    rather than trusted from the model. A hallucinated quote is dropped and counted,
    exactly like a miss in the deterministic extractor."""
    report = GateReport()
    client = provider()
    if not client.available:
        return [], report
    known = ", ".join(sorted(known_slugs))
    try:
        completion = client.complete_json(
            "You read resumes and report which skills the candidate actually evidences. "
            "Reply with JSON "
            '{"claims":[{"slug":"...","quote":"<verbatim substring of the resume>",'
            '"strength":"production|project|academic|mention"}]}. The quote must be copied '
            "character for character from the resume and must contain the evidence itself, "
            "not a section heading. Prefer the sentence that shows what they built and "
            "where. Use slugs from the known list when one fits. Do not infer: if the "
            "resume does not say it, do not return it.",
            f"Known skill slugs: {known}\n\nAlready found by the deterministic extractor: "
            f"{', '.join(already) or 'nothing'}\n\nResume:\n{document[:14000]}",
        )
    except Exception as error:  # noqa: BLE001
        report.reasons.append(_failure_reason(error))
        return [], report
    report.tokens += completion.tokens
    if not completion.data:
        return [], report

    sections = split_sections(document)
    order = {"production": 3, "project": 2, "academic": 1, "mention": 0}
    accepted: list[dict] = []
    seen: set[tuple[str, int]] = set()
    for item in completion.data.get("claims", []) or []:
        report.proposed += 1
        slug = str(item.get("slug", "")).strip().lower().replace(" ", "-")
        quote = str(item.get("quote", ""))
        if not slug:
            report.rejected += 1
            report.reasons.append("missing slug")
            continue
        if slug not in SKILLS:
            report.rejected += 1
            report.reasons.append(f"unknown slug: {slug}")
            continue
        span = _span_of(document, quote)
        if span is None:
            report.rejected += 1
            report.reasons.append(f"uncited: {slug}")
            continue
        if (slug, span[0]) in seen:
            report.rejected += 1
            report.reasons.append(f"duplicate: {slug}")
            continue
        seen.add((slug, span[0]))
        section = section_at(sections, span[0])
        strength = strength_for(section, quote)
        claimed = str(item.get("strength", "")).strip().lower()
        if claimed in order:
            # The section and the wording decide strength. The model may talk its own
            # proposal down, never up.
            strength = min((strength, claimed), key=lambda value: order[value])
        accepted.append({
            "slug": slug,
            "quote": quote,
            "start_offset": span[0],
            "end_offset": span[1],
            "section": section,
            "strength": strength,
            "confidence": confidence_for(strength, quote),
        })
        report.accepted += 1
    return accepted, report
