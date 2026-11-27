"""Writing through append_observation() against real Postgres (skipped without it; CI
fails instead of skipping)."""

from __future__ import annotations

import os
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import psycopg
import pytest

from resmap_ingest import comext
from resmap_ingest.db import append_all, ensure_source

URL = os.environ.get("DATABASE_URL")
if not URL and os.environ.get("CI"):
    raise RuntimeError("CI must run the ingest db tests: set DATABASE_URL")

pytestmark = pytest.mark.skipif(not URL, reason="DATABASE_URL not set")

FIXTURE = Path(__file__).parent / "fixtures" / "comext_sample.dat"


@pytest.fixture
def conn():
    with psycopg.connect(URL) as c:  # type: ignore[arg-type]
        ensure_source(c, comext.SOURCE)
        c.commit()
        yield c


def fresh_observations():
    """Fixture observations under a unique subject prefix, so tests don't collide."""
    tag = uuid.uuid4().hex[:8]
    published = datetime(2026, 4, 10, 9, 0, tzinfo=UTC)
    obs = comext.to_observations(comext.read_imports(FIXTURE), published)
    return [replace(o, subject_id=f"test-{tag}:{o.subject_id}") for o in obs], tag


def count(conn: psycopg.Connection, tag: str) -> int:
    row = conn.execute(
        "SELECT count(*) FROM observation WHERE subject_id LIKE %s", (f"test-{tag}:%",)
    ).fetchone()
    assert row is not None
    return int(row[0])


def test_appends_every_observation(conn):
    obs, tag = fresh_observations()
    assert append_all(conn, obs) == 6
    assert count(conn, tag) == 6


def test_rerunning_the_same_release_adds_nothing(conn):
    obs, tag = fresh_observations()
    append_all(conn, obs)
    append_all(conn, obs)
    assert count(conn, tag) == 6


def test_a_republished_month_is_a_new_vintage(conn):
    obs, tag = fresh_observations()
    append_all(conn, obs)
    later = datetime(2026, 6, 11, 9, 0, tzinfo=UTC)
    append_all(conn, [replace(o, received_at=later) for o in obs])
    assert count(conn, tag) == 12


def test_the_app_role_cannot_insert_directly(conn):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("INSERT INTO observation (subject_kind) VALUES ('edge')")
