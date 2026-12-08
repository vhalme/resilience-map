"""Writes observations through append_observation() (ADR 0008): the only way in.

Connects as the application role (DATABASE_URL), which may read observations but not
insert them directly; the function adds the outbox event in the same transaction and
ignores repeats of the same evidence.
"""

from __future__ import annotations

from collections.abc import Iterable

import psycopg

from .model import NewObservation, Source

APPEND = """
SELECT append_observation(
  %(subject_kind)s, %(subject_id)s, %(field)s, %(material_id)s,
  %(p10)s, %(p50)s, %(p90)s, %(unit)s,
  %(period_start)s, %(period_end)s, %(period_from_source)s,
  %(received_at)s, %(source_id)s, %(trust)s::real, %(basis)s,
  %(synthetic)s, %(request_id)s, %(consent_ref)s, %(external_id)s
)
"""


def ensure_source(conn: psycopg.Connection, source: Source) -> None:
    conn.execute(
        """
        INSERT INTO source (id, name, kind, url, licence, attribution)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (id) DO NOTHING
        """,
        (source.id, source.name, source.kind, source.url, source.licence, source.attribution),
    )


def append_all(conn: psycopg.Connection, observations: Iterable[NewObservation]) -> int:
    """Appends in one transaction: a loader run lands completely or not at all."""
    count = 0
    with conn.transaction(), conn.cursor() as cur:
        for o in observations:
            cur.execute(APPEND, o.__dict__)
            count += 1
    return count
