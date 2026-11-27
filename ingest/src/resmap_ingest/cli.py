"""resmap-ingest comext --from 202301 --to 202609 [--cache DIR] | resmap-ingest usgs"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

import psycopg

from . import comext, synthetic, usgs
from .db import append_all, ensure_source


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="resmap-ingest")
    sub = parser.add_subparsers(dest="command", required=True)
    c = sub.add_parser("comext", help="EU gallium imports from Eurostat Comext")
    c.add_argument("--from", dest="start", required=True, help="first month, YYYYMM")
    c.add_argument("--to", dest="end", required=True, help="last month, YYYYMM")
    c.add_argument("--cache", type=Path, default=Path("data/raw/comext"))
    c.add_argument(
        "--keep-archives",
        action="store_true",
        help="keep downloaded archives (30-45 MB each); deleted after loading by default",
    )
    sub.add_parser("usgs", help="World gallium production and capacity (USGS MCS 2026)")
    sub.add_parser("synthetic", help="Synthetic site layer for Germany (SPEC C1a)")
    args = parser.parse_args(argv)

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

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
        for month in comext.months(args.start, args.end):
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
