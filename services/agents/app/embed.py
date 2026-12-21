"""Chunking, embeddings and hybrid retrieval.

Embeddings come from a small local sentence-transformer (bge-small, 384
dims) so the stack needs no external API. If the model cannot be loaded the
code falls back to a deterministic hashing embedder: search still works,
just with weaker semantics, and /health says which one is live."""

from __future__ import annotations

import hashlib
import math
import re
from functools import lru_cache
from typing import Any

from . import db
from .config import EMBED_DIM, EMBED_MODEL
from .textspan import split_sections

MAX_CHARS = 520


@lru_cache(maxsize=1)
def _model():
    from fastembed import TextEmbedding

    return TextEmbedding(model_name=EMBED_MODEL)


def backend() -> str:
    try:
        _model()
        return f"fastembed:{EMBED_MODEL}"
    except Exception:  # pragma: no cover - depends on the host
        return "hash-fallback"


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    try:
        return [[float(x) for x in vector] for vector in _model().embed(texts)]
    except Exception:
        return [_hash_embed(text) for text in texts]


def _hash_embed(text: str) -> list[float]:
    vector = [0.0] * EMBED_DIM
    for token in re.findall(r"[a-z0-9+#.]{2,}", text.lower()):
        digest = hashlib.blake2b(token.encode(), digest_size=8).digest()
        index = int.from_bytes(digest[:4], "little") % EMBED_DIM
        vector[index] += 1.0 if digest[4] % 2 else -1.0
    norm = math.sqrt(sum(value * value for value in vector)) or 1.0
    return [value / norm for value in vector]


def chunk_document(text: str) -> list[dict[str, Any]]:
    """Split into ~500 character chunks that keep their document offsets."""
    chunks: list[dict[str, Any]] = []
    for section in split_sections(text):
        cursor = section.start
        buffer: list[str] = []
        buffer_start = cursor
        for line in text[section.start:section.end].splitlines(keepends=True):
            stripped = line.strip()
            if buffer and sum(len(part) for part in buffer) + len(stripped) > MAX_CHARS:
                content = " ".join(part for part in buffer if part).strip()
                if content:
                    chunks.append({
                        "section": section.name,
                        "content": content,
                        "start_offset": buffer_start,
                        "end_offset": buffer_start + len(content),
                    })
                buffer, buffer_start = [], cursor
            if stripped:
                buffer.append(stripped)
            cursor += len(line)
        content = " ".join(part for part in buffer if part).strip()
        if content:
            chunks.append({
                "section": section.name,
                "content": content,
                "start_offset": buffer_start,
                "end_offset": buffer_start + len(content),
            })
    return [chunk for chunk in chunks if len(chunk["content"]) > 20]


def store_chunks(cur, document_id: str, candidate_id: str, text: str) -> int:
    chunks = chunk_document(text)
    if not chunks:
        return 0
    vectors = embed_texts([chunk["content"] for chunk in chunks])
    for index, (chunk, vector) in enumerate(zip(chunks, vectors)):
        cur.execute(
            """insert into document_chunks
                 (document_id, candidate_id, chunk_index, section, content,
                  start_offset, end_offset, embedding)
               values (%s, %s, %s, %s, %s, %s, %s, %s::vector)""",
            (document_id, candidate_id, index, chunk["section"], chunk["content"],
             chunk["start_offset"], chunk["end_offset"], _vector_literal(vector)),
        )
    return len(chunks)


def _vector_literal(vector: list[float]) -> str:
    return "[" + ",".join(f"{value:.6f}" for value in vector) + "]"


def search(query: str, limit: int = 10, org_id: str | None = None) -> list[dict[str, Any]]:
    """Hybrid retrieval: cosine similarity blended with keyword rank."""
    vector = _vector_literal(embed_texts([query])[0])
    rows = db.fetch_all(
        """
        with q as (
          select %s::vector as qv, websearch_to_tsquery('english', %s) as tsq
        )
        select c.id, c.candidate_id, cand.full_name, cand.headline, cand.location,
               c.document_id, c.section, c.content, c.start_offset, c.end_offset,
               round((1 - (c.embedding <=> q.qv))::numeric, 4) as vector_score,
               round(least(1.0, ts_rank(to_tsvector('english', c.content), q.tsq) * 8)::numeric, 4)
                 as keyword_score
        from document_chunks c
        join candidates cand on cand.id = c.candidate_id
        cross join q
        where c.embedding is not null
          and (%s::uuid is null or cand.org_id = %s::uuid)
        order by (0.75 * (1 - (c.embedding <=> q.qv))
                  + 0.25 * least(1.0, ts_rank(to_tsvector('english', c.content), q.tsq) * 8)) desc
        limit %s
        """,
        (vector, query, org_id, org_id, limit),
    )
    for row in rows:
        row["score"] = round(
            0.75 * float(row["vector_score"]) + 0.25 * float(row["keyword_score"]), 4
        )
    return rows
