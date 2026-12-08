"""resmap-ingest comext --from 202301 --to 202609 [--cache DIR] | usgs | synthetic |
platform-inventory"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

import psycopg

from . import comext, platform, synthetic, usgs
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
    sub.add_parser("synthetic", help="Synthetic site layer for Germany (SPEC C1a)")
    pi = sub.add_parser(
        "platform-inventory",
        help="Consented site stock from the corporate platform stand-in (SPEC C2a)",
    )
    pi.add_argument("--url", default=os.environ.get("PLATFORM_URL", "http://localhost:3400"))
    args = parser.parse_args(argv)

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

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
            p = synthetic.generate(conn)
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
