"""News alerts (SPEC C6, ADR 0024): an LLM reads a news item; code decides what is kept.

The model extracts supply events into a fixed schema (structured outputs). Every event is
then checked against the item's own text: its quote must be there verbatim, and any figure
it states must be in that quote. A failing event is dropped. Each surviving event is an
alert; only a figure the text states (a share still allowed, a capacity in tonnes) also
becomes an observation, basis `inferred`. The model reports no confidence: code sets it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from .model import NewObservation, Source, market_id

MODEL = "claude-sonnet-5-5"
PROMPT_VERSION = "news@1"

EventType = Literal[
    "export_restriction",
    "export_restriction_lifted",
    "production_outage",
    "capacity_change",
    "other",
]
Product = Literal["gallium", "gaas_wafer", "rf_amplifier"]


class Event(BaseModel):
    type: EventType
    country: str = Field(
        description="ISO 3166 alpha-2 code of the country whose supply is affected"
    )
    product: Product
    effective_from: date | None = Field(
        description="When the event takes effect, only if the text gives a date; else null"
    )
    stated_share: float | None = Field(
        description=(
            "Share of normal supply still allowed (0 to 1), only if the text states it; "
            "a full ban is 0; else null"
        )
    )
    stated_capacity_t: float | None = Field(
        description="A capacity change in tonnes a year, only if the text states it; else null"
    )
    quote: str = Field(description="The sentence reporting the event, copied exactly")


class Extraction(BaseModel):
    relevant: bool = Field(
        description=(
            "Is the item about the supply of gallium, GaAs wafers or gallium-based RF amplifiers?"
        )
    )
    events: list[Event]


# The prompt is versioned with PROMPT_VERSION; change both together
SYSTEM = (Path(__file__).parent / "news_prompt.md").read_text()


@dataclass(frozen=True)
class NewsItem:
    id: str
    source: Source
    trust: float
    synthetic: bool
    title: str
    published: date
    url: str | None
    text: str


def item_from_json(d: dict[str, Any]) -> NewsItem:
    s = d["source"]
    official = not d["synthetic"]
    return NewsItem(
        id=d["id"],
        source=Source(
            id=s["id"],
            name=s["name"],
            kind="news",
            licence=s.get("licence"),
            attribution=(
                f"Source: {s['name']}, CC BY 4.0; extracted fields by Resilience Map"
                if official
                else None
            ),
        ),
        # The source's starting trust (SPEC C6): an official press release, or a test item
        trust=0.7 if official else 0.5,
        synthetic=d["synthetic"],
        title=d["title"],
        published=date.fromisoformat(d["published"]),
        url=d.get("url"),
        text=d["text"],
    )


# ---- The model call ---------------------------------------------------------------


def extract(client: Any, item: NewsItem, model: str = MODEL) -> tuple[Extraction | None, Any]:
    """One structured call at effort low. Returns (extraction or None if refused, usage)."""
    r = client.messages.parse(
        model=model,
        max_tokens=4000,
        system=SYSTEM,
        messages=[
            {
                "role": "user",
                "content": (
                    f"Title: {item.title}\nPublished: {item.published.isoformat()}\n\n{item.text}"
                ),
            }
        ],
        output_format=Extraction,
        output_config={"effort": "low"},
        # A declined request is re-run on another model instead of failing (ADR 0024)
        extra_headers={"anthropic-beta": "server-side-fallback-2026-07-01"},
        extra_body={"fallbacks": "default"},
    )
    if r.stop_reason == "refusal":
        return None, r.usage
    return r.parsed_output, r.usage


# ---- The checks (code, not the model) ------------------------------------------------

_ws = re.compile(r"\s+")


def _norm(s: str) -> str:
    return _ws.sub(" ", s).strip()


def _numbers(s: str) -> list[float]:
    return [float(x.replace(",", "")) for x in re.findall(r"\d[\d,]*(?:\.\d+)?", s)]


_PERCENT_WORDS = re.compile(r"\b(ban|bans|banned|prohibit\w*|halt\w*|all exports)\b", re.I)


def check(item: NewsItem, e: Event) -> list[str]:
    """Why an event cannot be stored; empty when it can."""
    problems: list[str] = []
    if not e.quote.strip() or _norm(e.quote) not in _norm(item.text):
        problems.append("quote not found in the item")
    if not re.fullmatch(r"[A-Z]{2}", e.country):
        problems.append(f"country {e.country!r} is not an ISO alpha-2 code")
    nums = _numbers(e.quote)
    if e.stated_share is not None:
        if not 0 <= e.stated_share <= 1:
            problems.append(f"stated_share {e.stated_share} is outside 0..1")
        # A share is stated as a number in the quote (40% -> 0.4), or a ban states 0
        elif not (
            any(
                abs(n - e.stated_share) < 1e-9 or abs(n - e.stated_share * 100) < 1e-6 for n in nums
            )
            or (e.stated_share == 0 and _PERCENT_WORDS.search(e.quote))
        ):
            problems.append(f"stated_share {e.stated_share} is not stated in the quote")
    if e.stated_capacity_t is not None and not any(
        abs(n - e.stated_capacity_t) < 1e-6 for n in nums
    ):
        problems.append(f"stated_capacity_t {e.stated_capacity_t} is not stated in the quote")
    if e.effective_from is not None and not _date_in_text(e.effective_from, item.text):
        problems.append(f"effective_from {e.effective_from} is not in the text")
    return problems


_MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
]


def _date_in_text(d: date, text: str) -> bool:
    month = _MONTHS[d.month - 1]
    forms = [d.isoformat(), f"{d.day} {month} {d.year}", f"{month} {d.day}, {d.year}"]
    if d.day == 1:  # "from January 2027" means its first day
        forms.append(f"{month} {d.year}")
    t = _norm(text)
    return any(f in t for f in forms)


# ---- What is stored ------------------------------------------------------------------


@dataclass(frozen=True)
class Alert:
    item_id: str
    event: Event
    confidence: float
    period_from_source: bool
    observations: list[NewObservation]


def confidence(item: NewsItem, e: Event) -> float:
    """The source's trust, times 0.7 when the publication date stands in for the event's."""
    return round(item.trust * (1 if e.effective_from else 0.7), 3)


def material(product: str) -> str:
    return product  # the watch-list products are the materials of SPEC 4.2


def to_alert(item: NewsItem, e: Event, received_at: datetime | None = None) -> Alert:
    received = received_at or datetime.now(UTC)
    start = e.effective_from or item.published
    trust = confidence(item, e)
    common = dict(
        subject_kind="node",
        subject_id=market_id(e.country, material(e.product)),
        material_id=material(e.product),
        period_start=start,
        period_end=start,
        period_from_source=e.effective_from is not None,
        received_at=received,
        source_id=item.source.id,
        trust=trust,
        basis="inferred",
        synthetic=item.synthetic,
    )
    obs: list[NewObservation] = []
    # Only figures the text states become numbers in the model (SPEC C6)
    if e.type == "export_restriction" and e.stated_share is not None:
        obs.append(
            NewObservation(
                field="export_allowed_share",
                p10=e.stated_share,
                p50=e.stated_share,
                p90=e.stated_share,
                unit="share",
                external_id=f"{item.id}:{e.type}:{e.country}:{e.product}:share",
                **common,
            )
        )
    if e.type == "capacity_change" and e.stated_capacity_t is not None:
        kg = e.stated_capacity_t * 1000
        obs.append(
            NewObservation(
                field="capacity",
                p10=kg,
                p50=kg,
                p90=kg,
                unit="kg/year",
                external_id=f"{item.id}:{e.type}:{e.country}:{e.product}:capacity",
                **common,
            )
        )
    return Alert(item.id, e, trust, e.effective_from is not None, obs)


def accept(item: NewsItem, x: Extraction) -> tuple[list[Event], list[tuple[Event, list[str]]]]:
    """Splits the model's events into those that pass the checks and those dropped (with why)."""
    if not x.relevant:
        return [], [(e, ["the item was judged not relevant"]) for e in x.events]
    kept, dropped = [], []
    for e in x.events:
        problems = check(item, e)
        (dropped.append((e, problems)) if problems else kept.append(e))
    return kept, dropped


# ---- Storage (migration 0012) ---------------------------------------------------------


def store(conn: Any, item: NewsItem, alerts: list[Alert], model: str, received_at: datetime) -> int:
    """Stores the item and its alerts in one transaction; a repeat of the same event from
    the same item adds nothing. Returns the number of new alerts."""
    from .db import APPEND, ensure_source

    new = 0
    with conn.transaction():
        ensure_source(conn, item.source)
        conn.execute(
            """
            INSERT INTO news_item
              (id, source_id, title, url, published, text, synthetic, received_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (id) DO NOTHING
            """,
            (
                item.id,
                item.source.id,
                item.title,
                item.url,
                item.published,
                item.text,
                item.synthetic,
                received_at,
            ),
        )
        for a in alerts:
            obs_id = None
            for o in a.observations:
                obs_id = conn.execute(APPEND, o.__dict__).fetchone()[0]
            e = a.event
            row = conn.execute(
                """
                INSERT INTO alert (item_id, type, country, product, effective_from, stated_share,
                  stated_capacity_t, quote, confidence, period_from_source, synthetic, model,
                  prompt_version, extracted_at, observation_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (item_id, type, country, product) DO NOTHING
                RETURNING id
                """,
                (
                    item.id,
                    e.type,
                    e.country,
                    e.product,
                    e.effective_from,
                    e.stated_share,
                    e.stated_capacity_t,
                    e.quote,
                    a.confidence,
                    a.period_from_source,
                    item.synthetic,
                    model,
                    PROMPT_VERSION,
                    received_at,
                    obs_id,
                ),
            ).fetchone()
            new += row is not None
    return new
