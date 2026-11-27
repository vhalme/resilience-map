"""Supply-network identity rows (SPEC 4.3): materials, markets, sites, edges.

Identity only; every number stays in observations. Inserts are idempotent (ON CONFLICT DO
NOTHING): loaders register what they meet, re-runs change nothing.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

import psycopg

from .model import market_id


@dataclass(frozen=True)
class Material:
    id: str
    name: str
    kind: str  # commodity | engineered
    unit: str


@dataclass(frozen=True)
class Node:
    id: str
    kind: str  # market | site
    country: str
    name: str
    synthetic: bool
    material_id: str | None = None
    company_id: str | None = None
    sector_id: str | None = None


@dataclass(frozen=True)
class Edge:
    id: str
    from_node: str
    to_node: str
    material_id: str
    kind: str  # trade | draw | output | direct
    synthetic: bool


def market_node(country: str, material: str) -> Node:
    return Node(
        id=market_id(country, material),
        kind="market",
        country=country,
        name=f"{country} {material.replace('_', ' ')} market",
        synthetic=False,
        material_id=material,
    )


def ensure_materials(conn: psycopg.Connection, materials: Iterable[Material]) -> None:
    for m in materials:
        conn.execute(
            "INSERT INTO material (id, name, kind, unit) VALUES (%s, %s, %s, %s) "
            "ON CONFLICT (id) DO NOTHING",
            (m.id, m.name, m.kind, m.unit),
        )


def ensure_nodes(conn: psycopg.Connection, nodes: Iterable[Node]) -> None:
    for n in nodes:
        conn.execute(
            "INSERT INTO node (id, kind, country, material_id, company_id, sector_id, name, "
            "synthetic) VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (id) DO NOTHING",
            (
                n.id,
                n.kind,
                n.country,
                n.material_id,
                n.company_id,
                n.sector_id,
                n.name,
                n.synthetic,
            ),
        )


def ensure_edges(conn: psycopg.Connection, edges: Iterable[Edge]) -> None:
    for e in edges:
        conn.execute(
            "INSERT INTO edge (id, from_node, to_node, material_id, kind, synthetic) "
            "VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (id) DO NOTHING",
            (e.id, e.from_node, e.to_node, e.material_id, e.kind, e.synthetic),
        )


def register_trade_graph(conn: psycopg.Connection, material: Material, source_id: str) -> int:
    """Creates market nodes and trade edges for every trade edge observed from a source."""
    ensure_materials(conn, [material])
    rows = conn.execute(
        "SELECT DISTINCT subject_id FROM observation "
        "WHERE source_id = %s AND subject_kind = 'edge' AND subject_id LIKE %s",
        (source_id, f"market:%:{material.id}->market:%:{material.id}"),
    ).fetchall()
    nodes: dict[str, Node] = {}
    edges: list[Edge] = []
    for (subject_id,) in rows:
        origin_id, destination_id = subject_id.split("->")
        origin, destination = origin_id.split(":")[1], destination_id.split(":")[1]
        for country in (origin, destination):
            node = market_node(country, material.id)
            nodes[node.id] = node
        edges.append(
            Edge(subject_id, origin_id, destination_id, material.id, "trade", synthetic=False)
        )
    ensure_nodes(conn, nodes.values())
    ensure_edges(conn, edges)
    return len(edges)
