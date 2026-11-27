"""Eurostat Comext loader: EU imports of gallium by member state and origin, monthly.

Source and licence: docs/DATA-SOURCES.md (CC BY 4.0, with Eurostat's exceptions). Only CN
8112 92 89 ("Unwrought gallium; gallium powders") isolates gallium; scrap is pooled with
other metals and is left out (SPEC 7).

Vintages: Eurostat republishes monthly files in place (the whole current year is
re-released each month). The publication date shown in the official bulk-download listing
becomes the observations' received date, so each re-release is a new vintage and a re-run
of the same release is a no-op (append_observation is idempotent). The publication date,
not the archive's earlier generation time, is used: a vintage must never be dated before
anyone could have downloaded it, or as-of backtests would see data early.
"""

from __future__ import annotations

import calendar
import re
import urllib.request
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb
import py7zr

from .model import NewObservation, Source, trade_edge_id

GALLIUM_CN8 = "81129289"
MATERIAL = "gallium"
BULK_URL = (
    "https://ec.europa.eu/eurostat/api/dissemination/files/"
    "?file=comext/COMEXT_DATA/PRODUCTS/full_v2_{month}.7z"
)
LISTING_URL = (
    "https://ec.europa.eu/eurostat/api/dissemination/files/"
    "?sort=1&dir=comext%2FCOMEXT_DATA%2FPRODUCTS"
)
# The listing gives local times without a zone; Eurostat is in Luxembourg.
LISTING_TZ = ZoneInfo("Europe/Luxembourg")
IMPORT_FLOW = 1

SOURCE = Source(
    id="eurostat-comext",
    name="Eurostat Comext (EU trade by CN8, monthly)",
    kind="statistics",
    url="https://ec.europa.eu/eurostat/web/international-trade-in-goods/database",
    licence="CC BY 4.0 (Eurostat copyright notice; exceptions for non-EU country data)",
    attribution="Source: Eurostat, Comext DS-045409, accessed {access_date}",
)

# Comext uses EL for Greece and XI for Northern Ireland; keep everything else as given.
COUNTRY_FIXES = {"EL": "GR"}

# Starting trust for official monthly trade statistics (a versioned rule parameter later).
TRUST = 0.95


@dataclass(frozen=True)
class MonthlyFlow:
    reporter: str
    partner: str
    period: str  # YYYYMM
    value_eur: float
    quantity_kg: float


def months(start: str, end: str) -> list[str]:
    """Inclusive list of YYYYMM months."""
    y, m = int(start[:4]), int(start[4:])
    ey, em = int(end[:4]), int(end[4:])
    out: list[str] = []
    while (y, m) <= (ey, em):
        out.append(f"{y}{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def parse_listing(html: str) -> dict[str, datetime]:
    """Publication time per month from the bulk-download listing (dd/mm/yyyy hh:mm:ss)."""
    found: dict[str, datetime] = {}
    pattern = r"full_v2_(\d{6})\.7z</a>.*?(\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2})"
    for month, stamp in re.findall(pattern, html, flags=re.S):
        found[month] = datetime.strptime(stamp, "%d/%m/%Y %H:%M:%S").replace(tzinfo=LISTING_TZ)
    return found


def published_dates() -> dict[str, datetime]:
    with urllib.request.urlopen(LISTING_URL, timeout=60) as resp:
        return parse_listing(resp.read().decode("utf-8", errors="replace"))


def download(month: str, published: datetime, cache: Path) -> Path:
    """Fetch one monthly release unless that published version is already cached."""
    cache.mkdir(parents=True, exist_ok=True)
    stamp = published.astimezone(ZoneInfo("UTC")).strftime("%Y%m%dT%H%M%SZ")
    target = cache / f"full_v2_{month}_{stamp}.7z"
    if not target.exists():
        tmp = target.with_suffix(".part")
        with (
            urllib.request.urlopen(BULK_URL.format(month=month), timeout=600) as resp,
            tmp.open("wb") as out,
        ):
            while chunk := resp.read(1 << 20):
                out.write(chunk)
        tmp.rename(target)
    return target


def extract(archive: Path, into: Path) -> Path:
    """Unpack the single .dat file of a monthly archive."""
    into.mkdir(parents=True, exist_ok=True)
    with py7zr.SevenZipFile(archive, mode="r") as z:
        names = [n for n in z.getnames() if n.endswith(".dat")]
        if len(names) != 1:
            raise ValueError(f"{archive.name}: expected one .dat file, found {names}")
        z.extract(path=into, targets=names)
    return into / names[0]


def read_imports(dat: Path, product: str = GALLIUM_CN8) -> list[MonthlyFlow]:
    """Imports of one CN8 product, summed over statistical procedures."""
    rows = duckdb.sql(
        """
        SELECT REPORTER, PARTNER, PERIOD,
               sum(VALUE_EUR)::DOUBLE AS value_eur,
               sum(QUANTITY_KG)::DOUBLE AS quantity_kg
        FROM read_csv($path, header = true, all_varchar = true,
                      columns = {
                        'REPORTER': 'VARCHAR', 'PARTNER': 'VARCHAR', 'TRADE_TYPE': 'VARCHAR',
                        'PRODUCT_NC': 'VARCHAR', 'PRODUCT_SITC': 'VARCHAR',
                        'PRODUCT_CPA21': 'VARCHAR', 'PRODUCT_CPA22': 'VARCHAR',
                        'PRODUCT_BEC': 'VARCHAR', 'PRODUCT_BEC5': 'VARCHAR',
                        'PRODUCT_SECTION': 'VARCHAR', 'FLOW': 'INTEGER',
                        'STAT_PROCEDURE': 'VARCHAR', 'SUPPL_UNIT': 'VARCHAR',
                        'PERIOD': 'VARCHAR', 'VALUE_EUR': 'DOUBLE', 'VALUE_NAC': 'DOUBLE',
                        'QUANTITY_KG': 'DOUBLE', 'QUANTITY_SUPPL_UNIT': 'DOUBLE'})
        WHERE PRODUCT_NC = $product AND FLOW = $flow
        GROUP BY ALL
        ORDER BY REPORTER, PARTNER, PERIOD
        """,
        params={"path": str(dat), "product": product, "flow": IMPORT_FLOW},
    ).fetchall()
    return [
        MonthlyFlow(
            reporter=COUNTRY_FIXES.get(r, r),
            partner=COUNTRY_FIXES.get(p, p),
            period=period,
            value_eur=v,
            quantity_kg=q,
        )
        for r, p, period, v, q in rows
    ]


def month_bounds(period: str) -> tuple[date, date]:
    y, m = int(period[:4]), int(period[4:])
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


def to_observations(flows: Iterable[MonthlyFlow], published: datetime) -> list[NewObservation]:
    """Two observations per trade edge and month: quantity and value, both reported."""
    out: list[NewObservation] = []
    for f in flows:
        start, end = month_bounds(f.period)
        edge = trade_edge_id(f.partner, f.reporter, MATERIAL)
        for field, value, unit in (
            ("volume", f.quantity_kg, "kg/month"),
            ("trade_value", f.value_eur, "EUR/month"),
        ):
            out.append(
                NewObservation(
                    subject_kind="edge",
                    subject_id=edge,
                    field=field,
                    material_id=MATERIAL,
                    p10=value,
                    p50=value,
                    p90=value,
                    unit=unit,
                    period_start=start,
                    period_end=end,
                    period_from_source=True,
                    received_at=published,
                    source_id=SOURCE.id,
                    trust=TRUST,
                    basis="reported",
                    synthetic=False,
                )
            )
    return out
