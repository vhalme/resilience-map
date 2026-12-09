"""Synthetic site layer (SPEC C1a): pure arithmetic, then the database round trip."""

from __future__ import annotations

import os
import uuid
from dataclasses import replace
from datetime import UTC, date, datetime
from pathlib import Path

import psycopg
import pytest

from resmap_ingest import comext, synthetic
from resmap_ingest.db import append_all, ensure_source
from resmap_ingest.graph import Material, ensure_materials

MONTHS = [(date(2026, 8, 1), date(2026, 8, 31)), (date(2026, 9, 1), date(2026, 9, 30))]
PUBLISHED = datetime(2026, 11, 13, 8, 0, tzinfo=UTC)


def draws_from(p: synthetic.Plan, market: str) -> float:
    return sum(o.p50 for o in p.observations if o.subject_id.startswith(f"{market}->"))


def test_known_draws_place_60_percent_of_the_average():
    p = synthetic.plan("gallium", "DE", 100.0, MONTHS, PUBLISHED)
    assert draws_from(p, "market:DE:gallium") == pytest.approx(0.6 * 100 * len(MONTHS))


def test_wafer_output_equals_gallium_draw_content_basis():
    p = synthetic.plan("gallium", "DE", 100.0, MONTHS, PUBLISHED)
    into_wafer_market = sum(
        o.p50 for o in p.observations if o.subject_id.endswith("->market:DE:gaas_wafer")
    )
    assert into_wafer_market == pytest.approx(draws_from(p, "market:DE:gallium"))


def test_everything_generated_is_synthetic_and_named_demo():
    p = synthetic.plan("gallium", "DE", 100.0, MONTHS, PUBLISHED)
    assert all(o.synthetic for o in p.observations)
    assert all(e.synthetic for e in p.edges)
    sites = [n for n in p.nodes if n.kind == "site"]
    assert sites and all(n.synthetic and n.name.startswith("Demo") for n in sites)
    assert all(name.startswith("Demo") for _, name in p.companies)


def test_one_company_has_two_plants():
    p = synthetic.plan("gallium", "DE", 100.0, MONTHS, PUBLISHED)
    plants = [n for n in p.nodes if n.company_id == "company:demo-wafer-works"]
    assert len(plants) == 2


URL = os.environ.get("DATABASE_URL")
FIXTURE = Path(__file__).parent / "fixtures" / "comext_sample.dat"


@pytest.mark.skipif(not URL, reason="DATABASE_URL not set")
def test_generate_is_reconciled_and_idempotent():
    tag = uuid.uuid4().hex[:8]
    base = f"testga{tag}"
    with psycopg.connect(URL) as conn:  # type: ignore[arg-type]
        ensure_source(conn, comext.SOURCE)
        ensure_materials(conn, [Material(base, base, "commodity", "kg")])
        conn.commit()
        flows = [f for f in comext.read_imports(FIXTURE) if f.reporter == "DE" or f.partner == "DE"]
        obs = [
            replace(
                o,
                # XT: a pretend country, so test rows never appear in Germany's views
                subject_id=o.subject_id.replace(":gallium", f":{base}").replace(":DE:", ":XT:"),
                material_id=base,
            )
            for o in comext.to_observations(flows, PUBLISHED)
        ]
        coverage = replace(
            comext.coverage_observation("202602", len(flows), PUBLISHED),
            subject_id=f"coverage:{comext.SOURCE.id}:{base}",
            material_id=base,
        )
        append_all(conn, [*obs, coverage])

        synthetic.generate(conn, base=base, country="XT", tag=f"{tag}-")
        synthetic.generate(conn, base=base, country="XT", tag=f"{tag}-")

        def one(sql: str, *args: object) -> float:
            row = conn.execute(sql, args).fetchone()
            assert row is not None
            return float(row[0])

        imports = one(
            "SELECT sum(p50) FROM observation WHERE field='volume' AND subject_id LIKE %s",
            f"market:%:{base}->market:XT:{base}",
        )
        draws = one(
            "SELECT sum(p50) FROM observation WHERE field='volume' AND subject_id LIKE %s",
            f"market:XT:{base}->site:{tag}-%",
        )
        generated = one(
            "SELECT count(*) FROM observation WHERE source_id=%s AND subject_id LIKE %s",
            synthetic.SOURCE.id,
            f"%site:{tag}-%",
        )
        assert imports == 6  # the fixture's CN -> DE flow
        assert draws == pytest.approx(0.6 * imports)
        assert generated == 8  # 8 edges x 1 month, once despite two runs


@pytest.mark.skipif(not URL, reason="DATABASE_URL not set")
def test_structure_only_needs_no_comext_and_writes_no_volumes():
    tag = uuid.uuid4().hex[:8]
    base = f"testga{tag}"  # a base with no loaded months: the full run would refuse it
    with psycopg.connect(URL) as conn:  # type: ignore[arg-type]
        with pytest.raises(RuntimeError):
            synthetic.generate(conn, base=base, country="XT", tag=f"{tag}-")
        synthetic.generate(conn, base=base, country="XT", tag=f"{tag}-", structure_only=True)
        synthetic.generate(conn, base=base, country="XT", tag=f"{tag}-", structure_only=True)

        # The confidential-request target group (as the API reads it) is populated
        wafer_users = conn.execute(
            "SELECT DISTINCT n.company_id FROM node n "
            "JOIN site_material sm ON sm.site_id = n.id "
            "WHERE n.kind = 'site' AND n.id LIKE %s AND sm.material_id = 'gaas_wafer'",
            (f"site:{tag}-%",),
        ).fetchall()
        volumes = conn.execute(
            "SELECT count(*) FROM observation WHERE subject_id LIKE %s",
            (f"%site:{tag}-%",),
        ).fetchone()
        assert len(wafer_users) == 3
        assert volumes == (0,)
