# Resilience Map (proof of concept)

A proof of concept of a supply-chain resilience tool for European governments, built on
public data: for one critical material (gallium) and one shock (a stop of Chinese
exports), it shows who in the EU is exposed and through how many steps, when the
shortfall hits, and who could make it up, with the source and confidence of every number.
It also demonstrates aggregate-only answers from data owners on clearly labelled
synthetic data.

Built by Vladimir Halme as a work sample: an independent take on a problem described in a
public job posting. It uses no data or knowledge from any company.

Status: Phase 0 (skeleton) done: one synthetic number travels from Postgres through the
API to the page with its provenance. See `docs/PLAN.md`.

## Run it

Requires Node 24, pnpm 10 and Docker.

```sh
cp .env.example .env          # local-only credentials
pnpm install
docker compose up -d --build  # postgres, migrate, api (:3100), web (:8088)
set -a; . ./.env; set +a      # export the database URLs for host commands
pnpm seed                     # one synthetic fixture observation
open http://localhost:8088
```

## Checks

```sh
pnpm check   # format, lint, typecheck, dependency rules, unit and database tests
pnpm e2e     # Playwright + axe (WCAG 2.1 AA) on the web app, API stubbed
```

Database tests run when `DATABASE_URL` and `DATABASE_URL_OWNER` are set (they are in CI,
which fails if they are missing).

Data attribution: CEPII BACI (Etalab Open Licence 2.0) and other sources listed in
`docs/DATA-SOURCES.md`.
