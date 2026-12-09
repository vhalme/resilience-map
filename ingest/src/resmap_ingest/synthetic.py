"""Synthetic site layer for Germany (SPEC C1a). Fictional, flagged synthetic everywhere.

It stands in for the site detail owners would provide, and is reconciled with real data:
plants draw fixed shares of the 12-month average of Germany's real gallium imports
(Comext), so known draws place 60% and the rest stays unattributed. Volumes are gallium
content in kg/month; a plant's wafer output equals its gallium draw (no yield loss).

`plan()` is pure (all the arithmetic); `generate()` reads the real base figures and writes.
Identifiers take a `tag` so tests can run on their own copy without touching real rows.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, date, datetime

import psycopg

from . import comext
from .db import append_all, ensure_source
from .graph import (
    Edge,
    Material,
    Node,
    ensure_edges,
    ensure_materials,
    ensure_nodes,
    market_node,
)
from .model import NewObservation, Source, market_id

SOURCE = Source(
    id="synthetic-generator",
    name="Synthetic site layer (invented for the demo)",
    kind="generator",
)

WAFER = Material("gaas_wafer", "GaAs wafers", "engineered", "kg Ga content")
AMPLIFIER = Material("rf_amplifier", "RF amplifiers", "engineered", "kg Ga content")

# Shares of the parent market's average monthly supply (SPEC C1a)
SHARE_WW_A = 0.35
SHARE_WW_B = 0.25
SHARE_RADAR = 0.40
SHARE_TELECOM = 0.35
SHARE_INTEGRATOR = 0.60

SECTORS = [
    ("semiconductors", "Semiconductors", False),
    ("defence", "Defence", True),
    ("telecom_equipment", "Telecom equipment", False),
    ("telecom_networks", "Telecom networks", False),
]

# A synthetic owner's own figures would be good evidence; the flag, not the trust, marks
# them as invented.
TRUST = 0.9
MONTHS = 12


@dataclass
class Plan:
    nodes: list[Node] = field(default_factory=list)
    edges: list[Edge] = field(default_factory=list)
    companies: list[tuple[str, str]] = field(default_factory=list)
    site_materials: list[tuple[str, str, str]] = field(default_factory=list)
    observations: list[NewObservation] = field(default_factory=list)


def plan(
    base: str,
    country: str,
    average_monthly_kg: float,
    months: list[tuple[date, date]],
    published: datetime,
    tag: str = "",
) -> Plan:
    """Everything the layer consists of, computed from the real 12-month average."""
    p = Plan()
    ga = market_id(country, base)
    wafer = market_id(country, WAFER.id)
    amp = market_id(country, AMPLIFIER.id)
    p.nodes += [
        Node(wafer, "market", country, f"{country} GaAs wafer market", False, WAFER.id),
        Node(amp, "market", country, f"{country} RF amplifier market", False, AMPLIFIER.id),
    ]

    def company(key: str, name: str) -> str:
        cid = f"company:{tag}{key}"
        p.companies.append((cid, name))
        return cid

    ww = company("demo-wafer-works", "Demo Wafer Works")
    radar_co = company("demo-radar-systems", "Demo Radar Systems")
    tel_co = company("demo-telecom-devices", "Demo Telecom Devices")
    bsi_co = company("demo-base-station-integrator", "Demo Base Station Integrator")

    def site(key: str, name: str, company_id: str, sector: str, uses: str, makes: str | None):
        sid = f"site:{tag}{key}"
        p.nodes.append(Node(sid, "site", country, name, True, None, company_id, sector))
        p.site_materials.append((sid, uses, "consumes"))
        if makes:
            p.site_materials.append((sid, makes, "produces"))
        return sid

    ww_a = site("demo-ww-a", "Demo Wafer Works, plant A", ww, "semiconductors", base, WAFER.id)
    ww_b = site("demo-ww-b", "Demo Wafer Works, plant B", ww, "semiconductors", base, WAFER.id)
    radar = site("demo-radar", "Demo Radar Systems", radar_co, "defence", WAFER.id, None)
    tel = site(
        "demo-telecom", "Demo Telecom Devices", tel_co, "telecom_equipment", WAFER.id, AMPLIFIER.id
    )
    bsi = site(
        "demo-integrator",
        "Demo Base Station Integrator",
        bsi_co,
        "telecom_networks",
        AMPLIFIER.id,
        None,
    )

    a = average_monthly_kg
    wafer_supply = (SHARE_WW_A + SHARE_WW_B) * a
    tel_draw = SHARE_TELECOM * wafer_supply
    flows = [
        (ga, ww_a, base, "draw", SHARE_WW_A * a),
        (ga, ww_b, base, "draw", SHARE_WW_B * a),
        (ww_a, wafer, WAFER.id, "output", SHARE_WW_A * a),
        (ww_b, wafer, WAFER.id, "output", SHARE_WW_B * a),
        (wafer, radar, WAFER.id, "draw", SHARE_RADAR * wafer_supply),
        (wafer, tel, WAFER.id, "draw", tel_draw),
        (tel, amp, AMPLIFIER.id, "output", tel_draw),
        (amp, bsi, AMPLIFIER.id, "draw", SHARE_INTEGRATOR * tel_draw),
    ]
    for src, dst, material, kind, kg in flows:
        eid = f"{src}->{dst}"
        p.edges.append(Edge(eid, src, dst, material, kind, synthetic=True))
        for start, end in months:
            p.observations.append(
                NewObservation(
                    subject_kind="edge",
                    subject_id=eid,
                    field="volume",
                    material_id=material,
                    p10=kg,
                    p50=kg,
                    p90=kg,
                    unit="kg/month",
                    period_start=start,
                    period_end=end,
                    period_from_source=True,
                    received_at=published,
                    source_id=SOURCE.id,
                    trust=TRUST,
                    basis="reported",
                    synthetic=True,
                )
            )
    return p


@dataclass(frozen=True)
class Base:
    months: list[tuple[date, date]]
    total_kg: float
    published: datetime


def read_base(conn: psycopg.Connection, base: str, country: str) -> Base:
    """The last 12 loaded months of the real market, its imports then, and the newest
    publication date among them (so the generated vintage is reproducible)."""
    months = conn.execute(
        "SELECT DISTINCT period_start, period_end FROM observation "
        "WHERE subject_id = %s ORDER BY period_start DESC LIMIT %s",
        (f"coverage:{comext.SOURCE.id}:{base}", MONTHS),
    ).fetchall()
    if not months:
        raise RuntimeError(f"no loaded months for {base}: run the Comext loader first")
    starts = [m[0] for m in months]
    row = conn.execute(
        """
        SELECT coalesce(sum(p50), 0), max(received_at) FROM (
          SELECT DISTINCT ON (subject_id, period_start) p50, received_at
          FROM observation
          WHERE source_id = %s AND field = 'volume' AND subject_kind = 'edge'
            AND subject_id LIKE %s AND period_start = ANY(%s)
          ORDER BY subject_id, period_start, received_at DESC
        ) latest
        """,
        (comext.SOURCE.id, f"market:%:{base}->{market_id(country, base)}", starts),
    ).fetchone()
    assert row is not None
    total, published = row
    if published is None:
        raise RuntimeError(f"no imports into {country} recorded in the loaded months")
    return Base(
        months=[(s, e) for s, e in reversed(months)], total_kg=float(total), published=published
    )


def generate(
    conn: psycopg.Connection,
    base: str = "gallium",
    country: str = "DE",
    tag: str = "",
    structure_only: bool = False,
) -> Plan:
    """`structure_only` writes the companies, sites and edges without any volumes, so it
    needs no Comext months: enough for the confidential-request flow (whose target groups
    are sites and their materials) on a fresh stack, e.g. the CI full loop. A later full
    run adds the volumes to the same rows."""
    if structure_only:
        # No months, so no observations: the average and the date are never used.
        p = plan(base, country, 0.0, [], datetime.now(UTC), tag)
    else:
        b = read_base(conn, base, country)
        p = plan(base, country, b.total_kg / len(b.months), b.months, b.published, tag)
    with conn.transaction():
        ensure_source(conn, SOURCE)
        ensure_materials(conn, [Material(base, base, "commodity", "kg"), WAFER, AMPLIFIER])
        ensure_nodes(conn, [market_node(country, base)])
        conn.execute(
            "INSERT INTO material_link (from_material, to_material, kind, coefficient, source_id) "
            "VALUES (%s, %s, 'input_to', 1.0, %s), (%s, %s, 'input_to', 1.0, %s) "
            "ON CONFLICT DO NOTHING",
            (base, WAFER.id, SOURCE.id, WAFER.id, AMPLIFIER.id, SOURCE.id),
        )
        for sid, name, priority in SECTORS:
            conn.execute(
                "INSERT INTO sector (id, name, priority) VALUES (%s, %s, %s) "
                "ON CONFLICT (id) DO NOTHING",
                (sid, name, priority),
            )
        for cid, name in p.companies:
            conn.execute(
                "INSERT INTO company (id, name, country, synthetic) VALUES (%s, %s, %s, true) "
                "ON CONFLICT (id) DO NOTHING",
                (cid, name, country),
            )
        ensure_nodes(conn, p.nodes)
        for site_id, material, role in p.site_materials:
            conn.execute(
                "INSERT INTO site_material (site_id, material_id, role) VALUES (%s, %s, %s) "
                "ON CONFLICT DO NOTHING",
                (site_id, material, role),
            )
        ensure_edges(conn, p.edges)
    append_all(conn, p.observations)
    return p
