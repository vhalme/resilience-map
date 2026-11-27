"""USGS Mineral Commodity Summaries 2026, gallium: primary production and capacity.

ScienceBase, which hosts the machine-readable data release, blocks automated clients with a
bot challenge, so the figures are transcribed from the public-domain chapter
(pubs.usgs.gov/periodicals/mcs2026/mcs2026-gallium.pdf, p. 2, "World Low-Purity Production
and Production Capacity") into data/usgs/mcs2026_gallium.csv. A test checks the 2024
countries against the stated world total.

Basis: a figure USGS marks as estimated ("e") is `inferred` with lower trust; China 2024,
from a named source (Asian Metal), is `reported`. Pooled figures for several countries
stay pooled: they are never split per country.
"""

from __future__ import annotations

import csv
from datetime import UTC, date, datetime
from pathlib import Path

from .model import NewObservation, Source, market_id

CSV = Path(__file__).resolve().parents[2] / "data" / "usgs" / "mcs2026_gallium.csv"
MATERIAL = "gallium"

# USGS states only "February 2026"; the end of that month is the earliest date we can be
# sure it was public. A vintage must never be dated before its data was available.
PUBLISHED = datetime(2026, 2, 28, 23, 59, tzinfo=UTC)

SOURCE = Source(
    id="usgs-mcs-2026",
    name="U.S. Geological Survey, Mineral Commodity Summaries 2026 (gallium)",
    kind="statistics",
    url="https://pubs.usgs.gov/periodicals/mcs2026/mcs2026-gallium.pdf",
    licence="US public domain; data release CC0 1.0",
    attribution="Credit: U.S. Geological Survey",
)

TRUST_REPORTED = 0.85
TRUST_ESTIMATED = 0.6


def subject_for(country: str) -> tuple[str, str]:
    """A single country is its market node; a pooled group keeps its composite id."""
    if "+" in country:
        return "node", f"countries:{country}:{MATERIAL}"
    return "node", market_id(country, MATERIAL)


def load(path: Path = CSV) -> list[NewObservation]:
    out: list[NewObservation] = []
    with path.open(newline="") as f:
        for row in csv.DictReader(f):
            year = int(row["year"])
            value = float(row["value_kg"])
            estimated = row["estimated"] == "true"
            kind, subject = subject_for(row["country"])
            out.append(
                NewObservation(
                    subject_kind=kind,  # type: ignore[arg-type]
                    subject_id=subject,
                    field=row["field"],
                    material_id=MATERIAL,
                    p10=value,
                    p50=value,
                    p90=value,
                    unit="kg/year",
                    period_start=date(year, 1, 1),
                    period_end=date(year, 12, 31),
                    period_from_source=True,
                    received_at=PUBLISHED,
                    source_id=SOURCE.id,
                    trust=TRUST_ESTIMATED if estimated else TRUST_REPORTED,
                    basis="inferred" if estimated else "reported",
                    synthetic=False,
                )
            )
    return out
