"""Postgres access. One connection pool, dict rows, and the few statements
that are shared between the API and the graph runner."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Any, Iterator

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import DATABASE_URL

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=8, open=True,
                               kwargs={"row_factory": dict_row, "autocommit": True})
    return _pool


@contextmanager
def cursor() -> Iterator[psycopg.Cursor]:
    with pool().connection() as conn:
        with conn.cursor() as cur:
            yield cur


@contextmanager
def transaction() -> Iterator[psycopg.Cursor]:
    """One unit of work: every statement inside commits together, or none does.

    The pool runs autocommit, which is right for the read paths and wrong for a
    write that spans several tables: without this, a failure halfway through an
    ingest leaves a candidate and a document behind with no claims against them.
    """
    with pool().connection() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                yield cur


def fetch_all(query: str, params: tuple | dict = ()) -> list[dict[str, Any]]:
    with cursor() as cur:
        cur.execute(query, params)
        return cur.fetchall()


def fetch_one(query: str, params: tuple | dict = ()) -> dict[str, Any] | None:
    rows = fetch_all(query, params)
    return rows[0] if rows else None


def execute(query: str, params: tuple | dict = ()) -> None:
    with cursor() as cur:
        cur.execute(query, params)


def org_id(slug: str | None = None) -> str:
    from .config import ORG_SLUG
    row = fetch_one("select id from organizations where slug = %s", (slug or ORG_SLUG,))
    if not row:
        raise LookupError(f"organization {slug or ORG_SLUG} is not seeded")
    return row["id"]


def append_step(run_id: str, step: dict[str, Any]) -> None:
    import json
    execute(
        "update agent_runs set steps = steps || %s::jsonb, node = %s where id = %s",
        (json.dumps([step]), step.get("node"), run_id),
    )
