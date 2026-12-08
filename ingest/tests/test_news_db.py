"""SPEC C6 storage (migration 0012): alerts and their observations, against Postgres."""

import os
import uuid
from datetime import UTC, date, datetime

import psycopg
import pytest

from resmap_ingest.model import Source
from resmap_ingest.news import Event, NewsItem, store, to_alert

URL = os.environ.get("DATABASE_URL")
if not URL and os.environ.get("CI"):
    raise RuntimeError("CI must run the ingest db tests: set DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="DATABASE_URL not set")

TEXT = (
    "From 1 July 2026, China will cap exports of gallium at 40% of the volume exported in 2025. "
    "A fire halted output at a gallium refinery in Japan."
)


def item() -> NewsItem:
    return NewsItem(
        id=f"test-{uuid.uuid4().hex[:8]}",
        source=Source(id="synthetic-news", name="Synthetic news items (eval)", kind="news"),
        trust=0.5,
        synthetic=True,
        title="Test item",
        published=date(2026, 6, 10),
        url=None,
        text=TEXT,
    )


QUOTA = Event(
    type="export_restriction",
    country="CN",
    product="gallium",
    effective_from=date(2026, 7, 1),
    stated_share=0.4,
    stated_capacity_t=None,
    quote=TEXT.split(" A fire")[0],
)
OUTAGE = Event(
    type="production_outage",
    country="JP",
    product="gallium",
    effective_from=None,
    stated_share=None,
    stated_capacity_t=None,
    quote="A fire halted output at a gallium refinery in Japan.",
)


@pytest.fixture
def conn():
    """One transaction per test, rolled back: alerts are append-only, so a test that
    committed would leave its rows for good. store() nests inside as a savepoint."""
    with psycopg.connect(URL) as c:  # type: ignore[arg-type]
        c.execute("SELECT 1")  # open the outer transaction
        yield c
        c.rollback()


def test_alerts_are_stored_with_an_observation_only_for_a_stated_figure(conn):
    it, now = item(), datetime.now(UTC)
    assert store(conn, it, [to_alert(it, QUOTA, now), to_alert(it, OUTAGE, now)], "m", now) == 2
    rows = conn.execute(
        "SELECT a.type, a.synthetic, a.confidence, o.field, o.p50, o.basis, o.synthetic "
        "FROM alert a LEFT JOIN observation o ON o.id = a.observation_id "
        "WHERE a.item_id = %s ORDER BY a.type",
        (it.id,),
    ).fetchall()
    assert rows[0][:2] == ("export_restriction", True)
    assert rows[0][3:] == ("export_allowed_share", 0.4, "inferred", True)
    assert rows[1][0] == "production_outage" and rows[1][3] is None
    assert rows[1][2] == pytest.approx(0.35)


def test_the_same_event_from_the_same_item_is_stored_once(conn):
    it, now = item(), datetime.now(UTC)
    store(conn, it, [to_alert(it, QUOTA, now)], "m", now)
    later = datetime.now(UTC)
    assert store(conn, it, [to_alert(it, QUOTA, later)], "m", later) == 0
    n = conn.execute("SELECT count(*) FROM alert WHERE item_id = %s", (it.id,)).fetchone()[0]
    obs = conn.execute(
        "SELECT count(*) FROM observation WHERE external_id LIKE %s", (f"{it.id}:%",)
    ).fetchone()[0]
    assert (n, obs) == (1, 1)


def test_alerts_cannot_be_changed_or_deleted(conn):
    it, now = item(), datetime.now(UTC)
    store(conn, it, [to_alert(it, OUTAGE, now)], "m", now)
    for stmt in (
        "UPDATE alert SET country = 'US' WHERE item_id = %s",
        "DELETE FROM alert WHERE item_id = %s",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(stmt, (it.id,))
        conn.rollback()
