"""Comext loader on a small invented fixture in the real file format."""

from __future__ import annotations

from datetime import UTC, date, datetime
from pathlib import Path

import py7zr
import pytest

from resmap_ingest import comext
from resmap_ingest.model import NewObservation

FIXTURE = Path(__file__).parent / "fixtures" / "comext_sample.dat"
PUBLISHED = datetime(2026, 4, 10, 9, 0, tzinfo=UTC)


def flows_by_edge():
    return {(f.partner, f.reporter): f for f in comext.read_imports(FIXTURE)}


def test_keeps_only_gallium_imports():
    flows = flows_by_edge()
    # DE<-JP is an export row, 8112 92 21 is pooled scrap, 2934 99 90 is another product
    assert set(flows) == {("CN", "DE"), ("CN", "GR"), ("DE", "FR")}


def test_sums_over_statistical_procedures():
    de_cn = flows_by_edge()[("CN", "DE")]
    assert de_cn.value_eur == 1500
    assert de_cn.quantity_kg == 6


def test_maps_eurostat_country_codes():
    assert ("CN", "GR") in flows_by_edge()  # EL -> GR


def test_keeps_intra_eu_imports_as_trade_between_markets():
    assert flows_by_edge()[("DE", "FR")].quantity_kg == 1


def test_observations_are_reported_point_values_per_month():
    obs = comext.to_observations(comext.read_imports(FIXTURE), PUBLISHED)
    assert len(obs) == 6  # 3 edges x (volume, trade_value)
    volume = next(
        o
        for o in obs
        if o.field == "volume" and o.subject_id == "market:CN:gallium->market:DE:gallium"
    )
    assert (volume.p10, volume.p50, volume.p90) == (6, 6, 6)
    assert volume.unit == "kg/month"
    assert volume.basis == "reported"
    assert volume.synthetic is False
    assert volume.received_at == PUBLISHED
    assert (volume.period_start, volume.period_end) == (date(2026, 2, 1), date(2026, 2, 28))


def test_month_bounds_handle_leap_years():
    assert comext.month_bounds("202402") == (date(2024, 2, 1), date(2024, 2, 29))


def test_months_are_inclusive_across_years():
    assert comext.months("202511", "202602") == ["202511", "202512", "202601", "202602"]


def test_extracts_the_single_dat_file(tmp_path: Path):
    archive = tmp_path / "full_v2_202602.7z"
    with py7zr.SevenZipFile(archive, "w") as z:
        z.write(FIXTURE, "full_202602.dat")
    dat = comext.extract(archive, tmp_path / "out")
    assert dat.read_text().startswith("REPORTER,PARTNER")


LISTING_SNIPPET = """
<tr><td><a href="/x?file=comext%2FCOMEXT_DATA%2FPRODUCTS%2Ffull_v2_202601.7z" rel="external"
target="_blank">full_v2_202601.7z</a></td><td>42.89 MB</td><td>7z</td>
<td>&nbsp;13/11/2026 09:58:01</td><td>Download</td></tr>
<tr><td><a href="/x" rel="external" target="_blank">full_v2_202609.7z</a></td>
<td>27.49 MB</td><td>7z</td><td>&nbsp;13/11/2026 10:02:44</td></tr>
"""


def test_reads_publication_dates_from_the_listing():
    dates = comext.parse_listing(LISTING_SNIPPET)
    assert set(dates) == {"202601", "202609"}
    jan = dates["202601"]
    assert jan.utcoffset() is not None  # zone-aware
    assert jan.astimezone(UTC) == datetime(2026, 11, 13, 8, 58, 1, tzinfo=UTC)  # CET = UTC+1


def test_observation_refuses_a_naive_received_date():
    with pytest.raises(ValueError, match="timezone"):
        NewObservation(
            subject_kind="edge",
            subject_id="x",
            field="volume",
            material_id="gallium",
            p10=1,
            p50=1,
            p90=1,
            unit="kg/month",
            period_start=date(2026, 2, 1),
            period_end=date(2026, 2, 28),
            period_from_source=True,
            received_at=datetime(2026, 4, 10),
            source_id="s",
            trust=0.9,
            basis="reported",
            synthetic=False,
        )


def make_fetch(responses: list[bytes]):
    """A fake download that serves the given bodies in order."""
    calls: list[str] = []

    def fetch(url: str, into: Path) -> None:
        calls.append(url)
        into.write_bytes(responses[len(calls) - 1])

    return fetch, calls


ARCHIVE = comext.SEVEN_ZIP_MAGIC + b"rest of an archive"
ERROR_PAGE = b"<!DOCTYPE html><title>Server temporarily unavailable</title>"


def test_retries_when_the_server_sends_an_error_page(tmp_path: Path):
    fetch, calls = make_fetch([ERROR_PAGE, ARCHIVE])
    waits: list[float] = []
    path = comext.download(
        "202206", PUBLISHED, tmp_path, waits=(1,), sleep=waits.append, fetch=fetch
    )
    assert path.read_bytes() == ARCHIVE
    assert len(calls) == 2
    assert waits[0] == 1  # waited before retrying


def test_never_caches_an_error_page(tmp_path: Path):
    fetch, _ = make_fetch([ERROR_PAGE, ERROR_PAGE])
    with pytest.raises(RuntimeError, match="no valid archive"):
        comext.download(
            "202206", PUBLISHED, tmp_path, waits=(1,), sleep=lambda _: None, fetch=fetch
        )
    assert list(tmp_path.iterdir()) == []


def test_uses_a_valid_cached_archive_without_downloading(tmp_path: Path):
    fetch, calls = make_fetch([ARCHIVE])
    comext.download("202206", PUBLISHED, tmp_path, sleep=lambda _: None, fetch=fetch)
    comext.download("202206", PUBLISHED, tmp_path, sleep=lambda _: None, fetch=fetch)
    assert len(calls) == 1


def test_an_unusable_listing_is_retried_then_fails():
    pages = iter([ERROR_PAGE.decode(), ERROR_PAGE.decode()])
    with pytest.raises(RuntimeError, match="listing unusable"):
        comext.published_dates(waits=(1,), sleep=lambda _: None, get=lambda: next(pages))


def test_a_listing_recovers_after_an_error_page():
    pages = iter([ERROR_PAGE.decode(), LISTING_SNIPPET])
    dates = comext.published_dates(waits=(1,), sleep=lambda _: None, get=lambda: next(pages))
    assert "202601" in dates


def test_coverage_records_a_loaded_month_even_without_flows():
    o = comext.coverage_observation("202602", 0, PUBLISHED)
    assert o.subject_id == "coverage:eurostat-comext:gallium"
    assert (o.p50, o.unit) == (0, "flows")
    assert (o.period_start, o.period_end) == (date(2026, 2, 1), date(2026, 2, 28))


# SPEC C1: for a chosen month, EU imports by origin sum to the total in the raw file. The
# expected figures are read from the file independently (csv, no DuckDB), in the real
# Comext format: two statistical procedures, intra-EU rows, an export row, pooled scrap,
# another month, and Eurostat's EL for Greece.
MONTH_FIXTURE = Path(__file__).parent / "fixtures" / "comext_month.dat"
EU27 = {
    "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR", "HR", "HU",
    "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK",
}  # fmt: skip


def test_eu_imports_by_origin_sum_to_the_raw_file_for_a_month():
    import csv
    from collections import defaultdict

    raw: dict[str, float] = defaultdict(float)
    with MONTH_FIXTURE.open() as f:
        for r in csv.DictReader(f):
            if (
                r["PRODUCT_NC"] == comext.GALLIUM_CN8
                and r["FLOW"] == "1"
                and r["PERIOD"] == "202603"
                and r["PARTNER"] not in EU27
            ):
                raw[r["PARTNER"]] += float(r["QUANTITY_KG"])

    loaded: dict[str, float] = defaultdict(float)
    for o in comext.to_observations(comext.read_imports(MONTH_FIXTURE), PUBLISHED):
        origin = o.subject_id.split(":")[1] if o.subject_kind == "edge" else None
        if o.field == "volume" and o.period_start == date(2026, 3, 1) and origin not in EU27:
            loaded[origin] += o.p50

    assert dict(loaded) == dict(raw) == {"CN": 6, "RU": 575, "TW": 337, "JP": 12.5}
    assert sum(loaded.values()) == sum(raw.values()) == 930.5
