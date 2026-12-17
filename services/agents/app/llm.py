"""Optional LLM layer.

The platform runs end to end without a model key: extraction, scoring and
ranking are deterministic. When a key is configured the model is used for two
narrow jobs, and both are gated: anything it returns without a quote that
exists verbatim in the source document is dropped and counted. The model can
never add a claim the documents do not contain."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

import httpx

from . import config
from .skills import SKILLS, category_of, skill_name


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


class OpenAIProvider:
    name = "openai"

    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model
        self.available = True

    def _post(self, system: str, user: str, json_mode: bool) -> Completion:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": user}],
            "temperature": 0,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        with httpx.Client(timeout=60) as client:
            response = client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json=payload,
            )
            response.raise_for_status()
            body = response.json()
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


def provider():
    if config.LLM_PROVIDER == "openai" and config.OPENAI_API_KEY:
        return OpenAIProvider(config.OPENAI_API_KEY, config.LLM_MODEL)
    if config.LLM_PROVIDER == "anthropic" and config.ANTHROPIC_API_KEY:
        return AnthropicProvider(config.ANTHROPIC_API_KEY, config.LLM_MODEL)
    return NullProvider()


@dataclass
class GateReport:
    proposed: int = 0
    accepted: int = 0
    rejected: int = 0
    tokens: int = 0
    reasons: list[str] = field(default_factory=list)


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
    completion = client.complete_json(
        "You extract hiring requirements from job descriptions. Reply with JSON "
        '{"competencies":[{"slug":"...","requirement":"must|nice","weight":1-5,'
        '"quote":"<verbatim substring of the JD>"}]}. Use slugs from the known list '
        "when one fits; invent a lower-case-hyphenated slug otherwise. The quote must "
        "be copied character for character from the JD.",
        f"Known skill slugs: {known}\n\nAlready detected: {', '.join(existing)}\n\nJD:\n{document}",
    )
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
    return client.complete_text(
        "You write two sentences for a recruiter summarising a candidate's "
        "evidence against a job. Only use facts present in the JSON. Never invent "
        "a skill, employer or number. If evidence is missing, say so plainly.",
        json.dumps(bundle)[:6000],
    )
