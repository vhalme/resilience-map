"""SPEC C6: the checks decide what is stored, not the model. Free and deterministic."""

from datetime import UTC, date, datetime

import pytest

from resmap_ingest.model import Source
from resmap_ingest.news import (
    Event,
    Extraction,
    NewsItem,
    _date_in_text,
    accept,
    check,
    to_alert,
)
from resmap_ingest.news_eval import load_items, load_recording, score

ITEM = NewsItem(
    id="t1",
    source=Source(id="synthetic-news", name="Synthetic", kind="news"),
    trust=0.5,
    synthetic=True,
    title="Gallium exports capped",
    published=date(2026, 6, 10),
    url=None,
    text=(
        "From 1 July 2026, China will cap exports of gallium at 40% of the volume exported in "
        "2025, the commerce ministry said. Separately, a refiner in Japan will add 10 tonnes a "
        "year of capacity."
    ),
)
QUOTA = (
    "From 1 July 2026, China will cap exports of gallium at 40% of the volume exported in "
    "2025, the commerce ministry said."
)


def ev(**kw) -> Event:
    base = dict(
        type="export_restriction",
        country="CN",
        product="gallium",
        effective_from=date(2026, 7, 1),
        stated_share=0.4,
        stated_capacity_t=None,
        quote=QUOTA,
    )
    return Event(**{**base, **kw})


def test_an_event_grounded_in_the_text_passes():
    assert check(ITEM, ev()) == []


def test_a_fabricated_quote_is_dropped():
    fake = ev(quote="China will ban all gallium exports from 1 July 2026.")
    assert "quote not found in the item" in check(ITEM, fake)


def test_a_figure_not_in_the_quote_is_dropped():
    assert any("stated_share" in p for p in check(ITEM, ev(stated_share=0.3)))
    assert any("stated_capacity_t" in p for p in check(ITEM, ev(stated_capacity_t=12)))


def test_a_ban_may_state_zero_without_a_number():
    item = NewsItem(
        **{**ITEM.__dict__, "text": "China has banned all exports of gallium from 15 May 2026."}
    )
    e = ev(
        stated_share=0,
        effective_from=date(2026, 5, 15),
        quote="China has banned all exports of gallium from 15 May 2026.",
    )
    assert check(item, e) == []


def test_a_date_the_text_does_not_give_is_dropped():
    assert any("effective_from" in p for p in check(ITEM, ev(effective_from=date(2026, 8, 1))))


def test_whitespace_differences_in_the_quote_are_tolerated():
    assert (
        check(ITEM, ev(quote=QUOTA.replace(" ", "  ").replace("gallium at", "gallium\nat"))) == []
    )


def test_a_stated_share_becomes_an_observation_basis_inferred_synthetic():
    a = to_alert(ITEM, ev(), received_at=datetime(2026, 12, 8, tzinfo=UTC))
    (o,) = a.observations
    assert (o.field, o.subject_id, o.p50, o.unit) == (
        "export_allowed_share",
        "market:CN:gallium",
        0.4,
        "share",
    )
    assert (o.basis, o.synthetic, o.period_start, o.period_from_source) == (
        "inferred",
        True,
        date(2026, 7, 1),
        True,
    )
    assert a.confidence == 0.5


def test_an_event_without_a_stated_figure_is_an_alert_and_no_observation():
    a = to_alert(ITEM, ev(stated_share=None, effective_from=None))
    assert a.observations == []
    # The publication date stands in, at lower confidence
    assert a.confidence == pytest.approx(0.35)
    assert not a.period_from_source


def test_a_capacity_in_tonnes_is_stored_in_kg_a_year():
    quote = "Separately, a refiner in Japan will add 10 tonnes a year of capacity."
    a = to_alert(
        ITEM,
        ev(
            type="capacity_change",
            country="JP",
            effective_from=None,
            stated_share=None,
            stated_capacity_t=10,
            quote=quote,
        ),
    )
    (o,) = a.observations
    assert (o.field, o.subject_id, o.p50, o.unit) == (
        "capacity",
        "market:JP:gallium",
        10000,
        "kg/year",
    )


def test_events_from_an_item_judged_not_relevant_are_not_kept():
    kept, dropped = accept(ITEM, Extraction(relevant=False, events=[ev()]))
    assert kept == [] and len(dropped) == 1


def test_the_eval_set_is_twenty_labelled_items_six_of_them_real():
    items = load_items()
    assert len(items) == 20
    assert sum(not i.synthetic for i, _ in items) == 6
    # Every labelled date and figure is in its item's text: the labels obey the same rule
    for item, label in items:
        for e in label["events"]:
            if e["effective_from"]:
                assert _date_in_text(date.fromisoformat(e["effective_from"]), item.text), item.id
            for f, scale in (("stated_share", 100), ("stated_capacity_t", 1)):
                if e[f]:  # a ban (0) is stated in words
                    assert f"{e[f] * scale:g}" in item.text, (item.id, f)


def test_the_recorded_live_run_meets_the_pass_marks():
    # ADR 0024 decision 5, deterministic tier: the recorded outputs through today's checks
    rep = score(load_recording("claude-sonnet-5-5"))
    assert rep.passed, rep.summary() + "\n" + "\n".join(rep.misses + rep.figures_wrong)


def test_a_fabricated_quote_in_the_recording_would_be_caught_and_cost_the_score():
    rec = load_recording("claude-sonnet-5-5")
    x = rec["syn-02-ban"]
    assert x is not None
    rec["syn-02-ban"] = x.model_copy(
        update={
            "events": [e.model_copy(update={"quote": "An invented sentence."}) for e in x.events]
        }
    )
    rep = score(rec)
    assert rep.fn == 1 and any("quote not found" in d for d in rep.dropped)
