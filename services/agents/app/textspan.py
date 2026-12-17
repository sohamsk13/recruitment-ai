"""Character-offset arithmetic for citations.

Everything here works on (start, end) character offsets into the original
document string, because that is what the database guard checks against.
No function may return a quote that is not text[start:end]."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from functools import lru_cache

from .skills import STRONG_CUES, WEAK_CUES

SECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("summary", re.compile(r"^(professional\s+)?(summary|profile|objective|about( me)?)$", re.I)),
    ("experience", re.compile(r"^(work\s+|professional\s+|employment\s+)?(experience|history)$|^experience$|^(work|employment)$", re.I)),
    ("projects", re.compile(r"^(personal\s+|key\s+|selected\s+)?projects?$|^projects?\s*(&\s*)?(work)?$", re.I)),
    ("education", re.compile(r"^(education|academics?|academic background|qualifications)$", re.I)),
    ("skills", re.compile(r"^(technical\s+)?(skills|skill set|technologies|tech stack|core competencies)$", re.I)),
    ("certifications", re.compile(r"^(certifications?|licenses?|courses?|training)$", re.I)),
    ("achievements", re.compile(r"^(achievements?|awards?|honors?|publications?)$", re.I)),
]

CITY_RE = re.compile(
    r"\b(Pune|Mumbai|Bengaluru|Bangalore|Hyderabad|Delhi|New Delhi|Gurgaon|Gurugram|Noida|"
    r"Chennai|Kolkata|Ahmedabad|Jaipur|Indore|Chandigarh|Coimbatore|Kochi|Remote)\b",
    re.I,
)
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(\+?\d{1,3}[\s\-]?)?(\(?\d{3,5}\)?[\s\-]?)\d{3}[\s\-]?\d{3,4}")
MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}
DATE_RANGE_RE = re.compile(
    r"(?:(?P<m1>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*)?"
    r"(?P<y1>19\d{2}|20\d{2})\s*(?:-|–|—|to|until)\s*"
    r"(?:(?P<m2>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*)?"
    r"(?P<y2>19\d{2}|20\d{2}|present|current|now)",
    re.I,
)


@dataclass(frozen=True)
class Section:
    name: str
    start: int
    end: int


def _heading_name(line: str) -> str | None:
    stripped = line.strip().strip(":-•*# ").strip()
    if not stripped or len(stripped) > 48:
        return None
    if stripped.endswith("."):
        return None
    for name, pattern in SECTION_PATTERNS:
        if pattern.match(stripped):
            return name
    if stripped.isupper() and 3 <= len(stripped) <= 40 and len(stripped.split()) <= 5:
        for name, pattern in SECTION_PATTERNS:
            if pattern.match(stripped.title()):
                return name
    return None


def split_sections(text: str) -> list[Section]:
    """Split a resume into named sections using heading lines."""
    lines = text.splitlines(keepends=True)
    marks: list[tuple[int, str]] = []
    offset = 0
    for line in lines:
        name = _heading_name(line)
        if name:
            marks.append((offset, name))
        offset += len(line)
    if not marks:
        return [Section("other", 0, len(text))]
    sections: list[Section] = []
    if marks[0][0] > 0:
        head = text[: marks[0][0]]
        sections.append(Section("summary" if len(head.strip()) < 600 else "other", 0, marks[0][0]))
    for i, (start, name) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else len(text)
        sections.append(Section(name, start, end))
    return sections


def section_at(sections: list[Section], pos: int) -> str:
    for section in sections:
        if section.start <= pos < section.end:
            return section.name
    return "other"


@lru_cache(maxsize=512)
def _boundary_re() -> re.Pattern[str]:
    return re.compile(r"[.!?](?=\s|$)|\n+|•|\u2022")


def sentence_span(text: str, pos: int, max_len: int = 420) -> tuple[int, int]:
    """Return trimmed (start, end) of the sentence/bullet containing pos."""
    start = 0
    for match in _boundary_re().finditer(text, 0, pos):
        start = match.end()
    match = _boundary_re().search(text, pos)
    end = match.end() if match else len(text)
    while start < pos and text[start].isspace():
        start += 1
    while end > pos and text[end - 1].isspace():
        end -= 1
    if end - start > max_len:  # keep the quote readable
        start = max(start, pos - 90)
        while start < pos and text[start].isspace():
            start += 1
        end = min(end, pos + max_len - 90)
        while end > pos and text[end - 1].isspace():
            end -= 1
    return start, end


def strength_for(section: str, quote: str) -> str:
    lowered = quote.lower()
    if section == "experience":
        strength = "production"
    elif section == "projects":
        strength = "project"
    elif section in ("education", "certifications"):
        strength = "academic"
    else:
        strength = "mention"
    if any(cue in lowered for cue in WEAK_CUES):
        strength = {"production": "project", "project": "mention", "academic": "mention"}.get(
            strength, "mention"
        )
    return strength


def confidence_for(strength: str, quote: str) -> float:
    base = {"production": 0.86, "project": 0.70, "academic": 0.56, "mention": 0.40}[strength]
    lowered = quote.lower()
    if any(cue in lowered for cue in STRONG_CUES):
        base += 0.06
    if any(cue in lowered for cue in WEAK_CUES):
        base -= 0.12
    if len(quote) > 240:
        base -= 0.03
    return round(max(0.2, min(0.95, base)), 2)


def extract_profile(text: str) -> dict:
    """Best-effort structured profile from raw resume text."""
    lines = [line.strip() for line in text.splitlines()]
    non_empty = [line for line in lines if line]
    email_match = EMAIL_RE.search(text)
    phone_match = PHONE_RE.search(text)
    name = non_empty[0] if non_empty else "Unknown candidate"
    if "@" in name or len(name) > 60:
        name = "Unknown candidate"
    headline = None
    for line in non_empty[1:6]:
        if "@" in line or PHONE_RE.search(line):
            continue
        if len(line) > 8:
            headline = line
            break
    location = None
    city = CITY_RE.search(text)
    if city:
        tail = text[city.end():city.end() + 16]
        extra = re.match(r"\s*,\s*([A-Z][A-Za-z ]{2,20})", tail)
        location = city.group(0).title() + (", " + extra.group(1).strip() if extra else "")
    return {
        "full_name": name,
        "email": email_match.group(0) if email_match else None,
        "phone": phone_match.group(0).strip() if phone_match else None,
        "headline": headline,
        "location": location,
        "years_experience": estimate_years(text),
    }


def estimate_years(text: str, as_of: date | None = None) -> float:
    """Total professional experience from date ranges, overlaps merged."""
    today = as_of or date.today()
    intervals: list[tuple[int, int]] = []
    for match in DATE_RANGE_RE.finditer(text):
        y1 = int(match.group("y1"))
        m1 = MONTHS.get((match.group("m1") or "jan").lower()[:3], 1)
        end_token = match.group("y2").lower()
        if end_token in ("present", "current", "now"):
            y2, m2 = today.year, today.month
        else:
            y2 = int(end_token)
            m2 = MONTHS.get((match.group("m2") or "dec").lower()[:3], 12)
        start = y1 * 12 + m1
        end = y2 * 12 + m2
        if end > start:
            intervals.append((start, end))
    if not intervals:
        return 0.0
    intervals.sort()
    merged: list[list[int]] = [list(intervals[0])]
    for start, end in intervals[1:]:
        if start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    months = sum(end - start for start, end in merged)
    return round(months / 12, 1)


def find_matches(text: str, aliases: tuple[str, ...]) -> list[tuple[int, int]]:
    """All word-boundary matches of any alias, as (start, end) offsets."""
    found: list[tuple[int, int]] = []
    for alias in aliases:
        # Tolerate the plural form ("REST APIs", "microservice"); the registry
        # stores the singular spelling.
        plural = r"s?" if len(alias) > 3 and alias[-1].isalpha() else ""
        pattern = re.compile(
            r"(?<![A-Za-z0-9])" + re.escape(alias) + plural + r"(?![A-Za-z0-9])", re.I
        )
        for match in pattern.finditer(text):
            found.append((match.start(), match.end()))
    found.sort()
    return found
