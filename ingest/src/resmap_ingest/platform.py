"""Inventory readings from the corporate platform stand-in (SPEC C2a, ADR 0021).

The platform sends readings in its own terms; this module translates them (an
anti-corruption layer). Per reading, in this order, it drops and counts it:

1. without consent whose scope is this deployment (`no_consent`): checked first, so a
   reading without consent never crosses, whatever else is wrong with it;
2. for a site not in our reviewed mapping, mappings/platform-sites.csv (`unmapped_site`);
3. for a material and unit we cannot convert (`unknown_unit`), or a quantity that is not a
   decimal (`malformed`).

Everything else becomes one `stock` observation on the mapped site: basis `reported`, the
reporting company as its source (via the platform), the consent reference with it, and the
platform's reading id as its external id, so a reading is stored once however often it is
fetched.
"""

from __future__ import annotations

import csv
import json
import re
import urllib.parse
import urllib.request
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

import psycopg

from .db import APPEND, ensure_source
from .model import NewObservation, Source

FEED = "platform-inventory"
# A company's own report of its stock (versioned rule parameter, SPEC C2a)
TRUST = 0.8
DEFAULT_SCOPE = "public-sector:resmap-demo"
MAPPING = Path(__file__).resolve().parents[2] / "mappings" / "platform-sites.csv"
# The platform's material and unit -> our material, our unit and the factor between them
UNITS: dict[tuple[str, str], tuple[str, str, float]] = {
    ("gallium", "kg"): ("gallium", "kg", 1.0),
}
DECIMAL = re.compile(r"^(0|[1-9][0-9]*)(\.[0-9]+)?$")


@dataclass(frozen=True)
class SiteMapping:
    node_id: str
    company_id: str
    company_name: str


@dataclass
class Translation:
    observations: list[NewObservation] = field(default_factory=list)
    sources: dict[str, Source] = field(default_factory=dict)
    dropped: Counter[str] = field(default_factory=Counter)


def read_mapping(path: Path = MAPPING) -> dict[str, str]:
    """Platform site id -> our node id, as reviewed (never matched automatically)."""
    with path.open(newline="") as f:
        return {row["platform_site_id"]: row["node_id"] for row in csv.DictReader(f)}


def company_source(m: SiteMapping) -> Source:
    """The reporting company is the source; the platform is only the channel."""
    return Source(
        id=f"{m.company_id}@platform",
        name=f"{m.company_name}, via the supply-chain platform (synthetic stand-in)",
        kind="company",
        licence="Shared by the company with consent for public-sector use in this deployment",
    )


def translate(
    readings: Iterable[dict],
    sites: dict[str, SiteMapping],
    scope: str,
    received_at: datetime,
) -> Translation:
    out = Translation()
    for r in readings:
        consent = r.get("consent")
        if not consent or consent.get("scope") != scope:
            out.dropped["no_consent"] += 1
            continue
        site = sites.get(r["platform_site_id"])
        if site is None:
            out.dropped["unmapped_site"] += 1
            continue
        unit = UNITS.get((r["material"], r["unit"]))
        if unit is None:
            out.dropped["unknown_unit"] += 1
            continue
        if not DECIMAL.match(str(r["quantity"])):
            out.dropped["malformed"] += 1
            continue
        material, our_unit, factor = unit
        qty = float(r["quantity"]) * factor
        as_of = date.fromisoformat(r["as_of"])
        source = company_source(site)
        out.sources[source.id] = source
        out.observations.append(
            NewObservation(
                subject_kind="node",
                subject_id=site.node_id,
                field="stock",
                material_id=material,
                p10=qty,
                p50=qty,
                p90=qty,
                unit=our_unit,
                period_start=as_of,
                period_end=as_of,
                period_from_source=True,
                received_at=received_at,
                source_id=source.id,
                trust=TRUST,
                basis="reported",
                synthetic=bool(r["synthetic"]),
                consent_ref=consent["ref"],
                external_id=f"platform:{r['reading_id']}",
            )
        )
    return out


def site_mappings(conn: psycopg.Connection, mapping: dict[str, str]) -> dict[str, SiteMapping]:
    """Resolves mapped node ids to their companies; a mapped node that is gone is an error."""
    out: dict[str, SiteMapping] = {}
    for platform_id, node_id in mapping.items():
        row = conn.execute(
            "SELECT c.id, c.name FROM node n JOIN company c ON c.id = n.company_id "
            "WHERE n.id = %s AND n.kind = 'site'",
            (node_id,),
        ).fetchone()
        if row is None:
            raise ValueError(f"mapping {platform_id} -> {node_id}: no such site")
        out[platform_id] = SiteMapping(node_id, row[0], row[1])
    return out


Fetch = Callable[[str | None], dict]


def http_fetch(base_url: str, key: str, limit: int = 100) -> Fetch:
    """One page after a cursor, with the bearer key (the contract: protocol/platform-api)."""

    def fetch(after: str | None) -> dict:
        query = {"limit": str(limit), **({"after": after} if after else {})}
        req = urllib.request.Request(
            f"{base_url}/v1/inventory-readings?{urllib.parse.urlencode(query)}",
            headers={"Authorization": f"Bearer {key}", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.load(res)

    return fetch


@dataclass
class RunSummary:
    stored: int = 0
    already_had: int = 0
    dropped: Counter[str] = field(default_factory=Counter)


def run(
    conn: psycopg.Connection,
    fetch: Fetch,
    sites: dict[str, SiteMapping],
    scope: str = DEFAULT_SCOPE,
    feed: str = FEED,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> RunSummary:
    """Reads from the stored cursor to the end of the feed. Each page lands in one
    transaction with the cursor after it, so a failed run resumes where it stopped."""
    summary = RunSummary()
    row = conn.execute("SELECT cursor FROM ingest_cursor WHERE feed = %s", (feed,)).fetchone()
    cursor = row[0] if row else None
    while True:
        page = fetch(cursor)
        items = page["items"]
        if not items:
            break
        t = translate(items, sites, scope, now())
        summary.dropped.update(t.dropped)
        with conn.transaction():
            for source in t.sources.values():
                ensure_source(conn, source)
            for o in t.observations:
                had = conn.execute(
                    "SELECT 1 FROM observation WHERE source_id = %s AND external_id = %s",
                    (o.source_id, o.external_id),
                ).fetchone()
                conn.execute(APPEND, o.__dict__)
                if had:
                    summary.already_had += 1
                else:
                    summary.stored += 1
            cursor = page["next_cursor"]
            conn.execute(
                """
                INSERT INTO ingest_cursor (feed, cursor, updated_at, last_run)
                VALUES (%s, %s, now(), %s)
                ON CONFLICT (feed) DO UPDATE
                  SET cursor = EXCLUDED.cursor, updated_at = now(), last_run = EXCLUDED.last_run
                """,
                (feed, cursor, json.dumps(summary_json(summary))),
            )
        if cursor is None:
            break
    return summary


def summary_json(s: RunSummary) -> dict:
    return {"stored": s.stored, "already_had": s.already_had, "dropped": dict(s.dropped)}
