"""resmap-ingest comext --from 202301 --to 202609 [--cache DIR] | usgs | synthetic |
platform-inventory"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

import psycopg

from . import comext, news, news_eval, platform, synthetic, usgs
from .db import append_all, ensure_source


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="resmap-ingest")
    sub = parser.add_subparsers(dest="command", required=True)
    c = sub.add_parser("comext", help="EU gallium imports from Eurostat Comext")
    span = c.add_mutually_exclusive_group(required=True)
    span.add_argument("--from", dest="start", help="first month, YYYYMM (with --to)")
    span.add_argument(
        "--latest",
        type=int,
        help="the newest N published months: the monthly run, which records new vintages",
    )
    c.add_argument("--to", dest="end", help="last month, YYYYMM (with --from)")
    c.add_argument("--cache", type=Path, default=Path("data/raw/comext"))
    c.add_argument(
        "--keep-archives",
        action="store_true",
        help="keep downloaded archives (30-45 MB each); deleted after loading by default",
    )
    sub.add_parser("usgs", help="World gallium production and capacity (USGS MCS 2026)")
    sy = sub.add_parser("synthetic", help="Synthetic site layer for Germany (SPEC C1a)")
    sy.add_argument(
        "--structure-only",
        action="store_true",
        help="companies, sites and edges without volumes; needs no Comext months (CI)",
    )
    pi = sub.add_parser(
        "platform-inventory",
        help="Consented site stock from the corporate platform stand-in (SPEC C2a)",
    )
    pi.add_argument("--url", default=os.environ.get("PLATFORM_URL", "http://localhost:3400"))
    nw = sub.add_parser(
        "news", help="Read news items (JSON files) into alerts (SPEC C6); needs ANTHROPIC_API_KEY"
    )
    nw.add_argument("dir", type=Path, help="a folder of item files, one JSON object each")
    nw.add_argument("--model", default=news.MODEL)
    ne = sub.add_parser(
        "news-eval", help="Live C6 extraction eval: 20 labelled items, records the outputs"
    )
    ne.add_argument("--model", default=news.MODEL)
    ne.add_argument("--budget", type=float, default=0.5, help="USD; stops before going over")
    args = parser.parse_args(argv)

    if args.command == "news-eval":
        return run_news_eval(args.model, args.budget)

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

    if args.command == "news":
        return run_news(url, args.dir, args.model)

    if args.command == "platform-inventory":
        key = os.environ.get("PLATFORM_API_KEY")
        if not key:
            print("PLATFORM_API_KEY is not set (pnpm keys:dev)", file=sys.stderr)
            return 2
        scope = os.environ.get("PLATFORM_CONSENT_SCOPE", platform.DEFAULT_SCOPE)
        with psycopg.connect(url) as conn:
            sites = platform.site_mappings(conn, platform.read_mapping())
            s = platform.run(conn, platform.http_fetch(args.url, key), sites, scope)
        dropped = ", ".join(f"{k} {v}" for k, v in sorted(s.dropped.items())) or "none"
        print(f"platform-inventory: {s.stored} stored, {s.already_had} already had")
        print(f"  dropped: {dropped}")
        return 0

    if args.command == "synthetic":
        with psycopg.connect(url) as conn:
            p = synthetic.generate(conn, structure_only=args.structure_only)
            print(
                f"synthetic: {len(p.nodes)} nodes, {len(p.edges)} edges, {len(p.observations)} obs"
            )
        return 0

    if args.command == "usgs":
        with psycopg.connect(url) as conn:
            ensure_source(conn, usgs.SOURCE)
            n = append_all(conn, usgs.load())
            print(f"usgs: {n} observations")
        return 0

    with psycopg.connect(url) as conn:
        ensure_source(conn, comext.SOURCE)
        conn.commit()
        listing = comext.published_dates()
        missing: list[str] = []
        if args.latest:
            wanted = sorted(m for m in listing if not m.endswith("52"))[-args.latest :]
        elif args.start and args.end:
            wanted = comext.months(args.start, args.end)
        else:
            parser.error("--from needs --to")
        for month in wanted:
            published = listing.get(month)
            if published is None:
                print(f"{month}: not in the Eurostat listing", file=sys.stderr)
                missing.append(month)
                continue
            archive = comext.download(month, published, args.cache)
            with tempfile.TemporaryDirectory() as tmp:
                dat = comext.extract(archive, Path(tmp))
                flows = comext.read_imports(dat)
            n = append_all(
                conn,
                [
                    *comext.to_observations(flows, published),
                    comext.coverage_observation(month, len(flows), published),
                ],
            )
            if not args.keep_archives:
                archive.unlink()
            print(f"{month}: {len(flows)} flows, {n} observations (published {published:%Y-%m-%d})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


def run_news_eval(model: str, budget: float) -> int:
    """Calls the model once per item; needs ANTHROPIC_API_KEY. Exits 1 below the pass marks."""
    import anthropic

    client = anthropic.Anthropic()
    results: dict[str, object] = {}
    parsed: dict[str, news.Extraction | None] = {}
    usage: list[dict[str, int]] = []
    for item, _ in news_eval.load_items():
        if news_eval.cost(model, usage) >= budget:
            print(f"budget reached before {item.id}", file=sys.stderr)
            break
        x, u = news.extract(client, item, model)
        usage.append({"input_tokens": u.input_tokens, "output_tokens": u.output_tokens})
        parsed[item.id] = x
        results[item.id] = x.model_dump(mode="json") if x else None
    path = news_eval.save_recording(model, results, usage)
    rep = news_eval.score(parsed)
    for line in rep.misses + rep.figures_wrong + rep.dropped:
        print("  -", line)
    print(f"{model}: {rep.summary()}; ${news_eval.cost(model, usage):.3f}; recorded in {path.name}")
    return 0 if rep.passed else 1


def run_news(url: str, folder: Path, model: str) -> int:
    """Each item: extract, check, store. Dropped events are reported, never stored."""
    import json
    from datetime import UTC, datetime

    import anthropic

    client = anthropic.Anthropic()
    files = sorted(folder.glob("*.json"))
    stored = dropped = 0
    with psycopg.connect(url) as conn:
        for f in files:
            item = news.item_from_json(json.loads(f.read_text()))
            x, _ = news.extract(client, item, model)
            if x is None:
                print(f"  {item.id}: the model declined", file=sys.stderr)
                continue
            kept, out = news.accept(item, x)
            now = datetime.now(UTC)
            stored += news.store(
                conn, item, [news.to_alert(item, e, now) for e in kept], model, now
            )
            for e, why in out:
                dropped += 1
                print(f"  {item.id}: dropped {e.type} {e.country}: {'; '.join(why)}")
    print(f"news: {len(files)} items, {stored} new alerts, {dropped} events dropped")
    return 0
