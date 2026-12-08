"""The observation shape loaders produce; mirrors append_observation() (SPEC 4.5)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal

SubjectKind = Literal["edge", "node", "node_group"]
Basis = Literal["reported", "derived", "inferred"]


@dataclass(frozen=True)
class Source:
    id: str
    name: str
    kind: Literal["statistics", "company", "news", "analyst", "generator"]
    url: str | None = None
    licence: str | None = None
    attribution: str | None = None


@dataclass(frozen=True)
class NewObservation:
    subject_kind: SubjectKind
    subject_id: str
    field: str
    material_id: str | None
    p10: float
    p50: float
    p90: float
    unit: str
    period_start: date
    period_end: date
    period_from_source: bool
    received_at: datetime
    source_id: str
    trust: float
    basis: Basis
    synthetic: bool
    request_id: str | None = None
    # The owner's consent the figure crossed under (ADR 0021 decision 6)
    consent_ref: str | None = None
    # The source's own id for the item: the same item is stored once (migration 0010)
    external_id: str | None = None

    def __post_init__(self) -> None:
        if not (self.p10 <= self.p50 <= self.p90):
            raise ValueError(
                f"range out of order for {self.subject_id}: {self.p10, self.p50, self.p90}"
            )
        if not 0 <= self.trust <= 1:
            raise ValueError("trust must be within 0..1")
        if self.received_at.tzinfo is None:
            raise ValueError("received_at must be timezone-aware")


def market_id(country: str, material: str) -> str:
    """Node id of a national market (SPEC 4.3): one per material and country."""
    return f"market:{country}:{material}"


def trade_edge_id(origin: str, destination: str, material: str) -> str:
    return f"{market_id(origin, material)}->{market_id(destination, material)}"
