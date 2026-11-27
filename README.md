# Resilience Map (proof of concept)

A proof of concept of a supply-chain resilience tool for European governments, built on
public data: for one critical material (gallium) and one shock (a stop of Chinese
exports), it shows who in the EU is exposed and through how many steps, when the
shortfall hits, and who could make it up, with the source and confidence of every number.
It also demonstrates aggregate-only answers from data owners on clearly labelled
synthetic data.

Built by Vladimir Halme as a work sample: an independent take on a problem described in a
public job posting. It uses no data or knowledge from any company.

Status: Phase 1 done: real EU gallium imports (Eurostat, monthly since 2021) on the
Overview, and a supply network with a clearly marked synthetic site layer for Germany.
See `docs/PLAN.md`.

## Run it

Requires Node 24, pnpm 10 and Docker.

```sh
cp .env.example .env          # local-only credentials
pnpm install
docker compose up -d --build  # postgres, migrate, api (:3100), web (:8088)
set -a; . ./.env; set +a      # export the database URLs for host commands
pnpm seed                     # one synthetic fixture observation
cd ingest
uv run resmap-ingest comext --from 202101 --to 202609   # real data, ~1-2 min a month
uv run resmap-ingest usgs                               # production and capacity
uv run resmap-ingest synthetic                          # synthetic site layer (Germany)
cd ..
open http://localhost:8088
```

## Monthly data run

`pnpm ingest:monthly` loads the newest 12 published Comext months and refreshes the
synthetic layer. Eurostat republishes recent months, so each run records new vintages;
re-running the same release adds nothing. Scheduling it needs a persistent database, so it
becomes a Kubernetes CronJob with the deployment (Phase 7).

## Checks

```sh
pnpm check   # format, lint, typecheck, dependency rules, unit and database tests
pnpm e2e     # Playwright + axe (WCAG 2.1 AA) on the web app, API stubbed
```

Database tests run when `DATABASE_URL` and `DATABASE_URL_OWNER` are set (they are in CI,
which fails if they are missing).

Data attribution: CEPII BACI (Etalab Open Licence 2.0) and other sources listed in
`docs/DATA-SOURCES.md`.
