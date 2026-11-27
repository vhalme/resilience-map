"""The USGS transcription against the totals printed in the chapter."""

from __future__ import annotations

from resmap_ingest import usgs


def by(field: str, year: int) -> dict[str, float]:
    return {
        o.subject_id: o.p50 for o in usgs.load() if o.field == field and o.period_start.year == year
    }


def test_2024_production_sums_to_the_stated_world_total():
    assert sum(by("production", 2024).values()) == 848_000  # "World total (rounded)"


def test_china_share_of_2024_production_is_99_percent():
    p = by("production", 2024)
    assert round(p["market:CN:gallium"] / sum(p.values()), 2) == 0.99


def test_2025_capacity_matches_the_rounded_world_total():
    total = sum(by("capacity", 2025).values())
    assert abs(total - 1_700_000) / 1_700_000 < 0.02  # 1,720,000 vs "e1,700,000"


def test_estimates_are_inferred_and_reported_figures_are_reported():
    obs = {(o.subject_id, o.field, o.period_start.year): o for o in usgs.load()}
    china_2024 = obs[("market:CN:gallium", "production", 2024)]
    china_2025 = obs[("market:CN:gallium", "production", 2025)]
    assert (china_2024.basis, china_2024.trust) == ("reported", usgs.TRUST_REPORTED)
    assert (china_2025.basis, china_2025.trust) == ("inferred", usgs.TRUST_ESTIMATED)


def test_pooled_countries_stay_pooled():
    pooled = [o for o in usgs.load() if "+" in o.subject_id]
    assert [o.subject_id for o in pooled] == ["countries:DE+HU+KZ+KR+UA:gallium"]


def test_never_dated_before_publication():
    assert all(o.received_at == usgs.PUBLISHED for o in usgs.load())
