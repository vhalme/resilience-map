"""Inventory readings from the corporate platform stand-in (SPEC C2a, ADR 0021): the
contract's examples translate as the spec says, consent is checked first, and against
Postgres no reading without consent is ever stored and a reading is stored once."""

from __future__ import annotations

import csv
import os
import uuid
from datetime import UTC, date, datetime
from pathlib import Path

import psycopg
import pytest
import yaml

from resmap_ingest import platform
from resmap_ingest.graph import Node, ensure_nodes
from resmap_ingest.platform import SiteMapping, translate

CONTRACT = Path(__file__).resolve().parents[2] / "protocol" / "platform-api" / "v1.yaml"
SCOPE = platform.DEFAULT_SCOPE
NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
SITES = {
    "PS-1001": SiteMapping("site:demo-ww-a", "company:demo-wafer-works", "Demo Wafer Works"),
    "PS-1002": SiteMapping("site:demo-ww-b", "company:demo-wafer-works", "Demo Wafer Works"),
}


def example_page() -> dict:
    spec = yaml.safe_load(CONTRACT.read_text())
    op = spec["paths"]["/v1/inventory-readings"]["get"]
    return op["responses"]["200"]["content"]["application/json"]["examples"]["page"]["value"]


def consented() -> dict:
    return next(r for r in example_page()["items"] if r["consent"])


def test_the_contract_example_translates_as_the_spec_says():
    t = translate(example_page()["items"], SITES, SCOPE, NOW)
    assert t.dropped == {"no_consent": 1}  # plant B
    [o] = t.observations
    r = consented()
    assert (o.subject_kind, o.subject_id, o.field, o.material_id, o.unit) == (
        "node",
        "site:demo-ww-a",
        "stock",
        "gallium",
        "kg",
    )
    assert o.p10 == o.p50 == o.p90 == float(r["quantity"])
    assert o.period_start == o.period_end == date.fromisoformat(r["as_of"])
    assert o.period_from_source and o.received_at == NOW
    assert (o.basis, o.trust, o.synthetic) == ("reported", 0.8, True)
    assert o.consent_ref == r["consent"]["ref"]
    assert o.external_id == f"platform:{r['reading_id']}"
    # The reporting company is the source; the platform is the channel
    assert o.source_id == "company:demo-wafer-works@platform"
    assert t.sources[o.source_id].kind == "company"


def test_consent_is_checked_before_anything_else():
    bad = {**consented(), "consent": None, "platform_site_id": "PS-9999", "unit": "lb"}
    other_scope = {**consented(), "consent": {**consented()["consent"], "scope": "elsewhere"}}
    t = translate([bad, other_scope], SITES, SCOPE, NOW)
    assert t.dropped == {"no_consent": 2}
    assert t.observations == []


def test_unmapped_sites_unknown_units_and_bad_quantities_are_dropped_and_counted():
    t = translate(
        [
            {**consented(), "platform_site_id": "PS-2040"},
            {**consented(), "unit": "lb"},
            {**consented(), "material": "germanium"},
            {**consented(), "quantity": "-3"},
        ],
        SITES,
        SCOPE,
        NOW,
    )
    assert t.dropped == {"unmapped_site": 1, "unknown_unit": 2, "malformed": 1}
    assert t.observations == []


def test_the_mapping_is_reviewed_and_leaves_the_unknown_site_out():
    with platform.MAPPING.open(newline="") as f:
        rows = list(csv.DictReader(f))
    assert {r["platform_site_id"] for r in rows} == {"PS-1001", "PS-1002"}
    assert all(r["reviewed_by"] and date.fromisoformat(r["reviewed_on"]) for r in rows)


# ---- Against Postgres -----------------------------------------------------------------

URL = os.environ.get("DATABASE_URL")
OWNER_URL = os.environ.get("DATABASE_URL_OWNER")
if not URL and os.environ.get("CI"):
    raise RuntimeError("CI must run the ingest db tests: set DATABASE_URL")
db = pytest.mark.skipif(not URL, reason="DATABASE_URL not set")


@pytest.fixture
def tagged():
    """A synthetic company with two sites of its own, removed afterwards (as the owner role:
    the app role may not delete observations)."""
    tag = uuid.uuid4().hex[:8]
    company = f"company:test-{tag}"
    a, b = f"site:test-{tag}-a", f"site:test-{tag}-b"
    with psycopg.connect(URL) as conn:  # type: ignore[arg-type]
        conn.execute(
            "INSERT INTO company (id, name, country, synthetic) VALUES (%s, %s, 'XT', true)",
            (company, f"Demo Test {tag}"),
        )
        ensure_nodes(
            conn,
            [
                Node(n, "site", "XT", f"Demo test site {n}", True, None, company, "semiconductors")
                for n in (a, b)
            ],
        )
        conn.commit()
    yield {"tag": tag, "company": company, "a": a, "b": b, "feed": f"test-{tag}"}
    if OWNER_URL:
        with psycopg.connect(OWNER_URL) as conn:
            source = f"{company}@platform"
            conn.execute("DELETE FROM outbox WHERE key IN (%s, %s)", (f"node:{a}", f"node:{b}"))
            conn.execute("DELETE FROM observation WHERE source_id = %s", (source,))
            conn.execute("DELETE FROM source WHERE id = %s", (source,))
            conn.execute("DELETE FROM ingest_cursor WHERE feed LIKE %s", (f"test-{tag}%",))
            conn.execute("DELETE FROM node WHERE id IN (%s, %s)", (a, b))
            conn.execute("DELETE FROM company WHERE id = %s", (company,))


def feed(readings: list[dict], page_size: int = 2):
    """A fake platform: pages of the given readings, the cursor being an offset."""

    def fetch(after: str | None) -> dict:
        start = int(after) if after else 0
        items = readings[start : start + page_size]
        return {"items": items, "next_cursor": str(start + len(items)) if items else None}

    return fetch


@db
def test_only_consented_readings_reach_the_database_and_each_only_once(tagged):
    weeks = ["2026-11-16", "2026-11-23", "2026-11-30"]

    def reading(site: str, week: str, consent: bool) -> dict:
        return {
            **consented(),
            "reading_id": str(uuid.uuid4()),
            "platform_site_id": site,
            "as_of": week,
            "consent": consented()["consent"] if consent else None,
        }

    readings = [
        *(reading("T-A", w, True) for w in weeks),
        *(reading("T-B", w, False) for w in weeks),  # mapped, but no consent
        *(reading("T-X", w, True) for w in weeks),  # consented, but not mapped
    ]
    name = f"Demo Test {tagged['tag']}"
    sites = {
        "T-A": SiteMapping(tagged["a"], tagged["company"], name),
        "T-B": SiteMapping(tagged["b"], tagged["company"], name),
    }
    with psycopg.connect(URL) as conn:  # type: ignore[arg-type]
        s = platform.run(conn, feed(readings), sites, feed=tagged["feed"], now=lambda: NOW)
        assert (s.stored, s.already_had) == (3, 0)
        assert s.dropped == {"no_consent": 3, "unmapped_site": 3}

        rows = conn.execute(
            "SELECT subject_id, consent_ref, external_id, basis, synthetic FROM observation "
            "WHERE subject_id IN (%s, %s) ORDER BY period_start",
            (tagged["a"], tagged["b"]),
        ).fetchall()
        assert [r[0] for r in rows] == [tagged["a"]] * 3  # nothing at all for site B
        assert all(r[1] == consented()["consent"]["ref"] and r[3] == "reported" for r in rows)
        assert all(r[2].startswith("platform:") and r[4] for r in rows)

        stored = conn.execute(
            "SELECT cursor, last_run FROM ingest_cursor WHERE feed = %s", (tagged["feed"],)
        ).fetchone()
        assert stored is not None
        assert stored[0] == "9"
        assert stored[1]["dropped"] == {"no_consent": 3, "unmapped_site": 3}

        # The feed read again from the start (a lost cursor: another feed name), a day
        # later: nothing new is stored
        later = datetime(2026, 12, 9, 12, 0, tzinfo=UTC)
        lost = f"{tagged['feed']}-again"
        again = platform.run(conn, feed(readings), sites, feed=lost, now=lambda: later)
        assert (again.stored, again.already_had) == (0, 3)
        n = conn.execute(
            "SELECT count(*) FROM observation WHERE subject_id = %s", (tagged["a"],)
        ).fetchone()
        assert n is not None and n[0] == 3


@db
def test_every_mapped_node_is_a_site_of_a_company():
    with psycopg.connect(URL) as conn:  # type: ignore[arg-type]
        sites = platform.site_mappings(conn, platform.read_mapping())
    assert set(sites) == {"PS-1001", "PS-1002"}
    assert {m.company_id for m in sites.values()} == {"company:demo-wafer-works"}
