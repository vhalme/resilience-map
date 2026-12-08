# Resilience Map (proof of concept)

A proof of concept of a supply-chain resilience tool for European governments, built on
public data: for one critical material (gallium) and one shock (a stop of Chinese
exports), it shows who in the EU is exposed and through how many steps, when the
shortfall hits, and who could make it up, with the source and confidence of every number.
It also demonstrates aggregate-only answers from data owners on clearly labelled
synthetic data.

Built by Vladimir Halme as a work sample: an independent take on a problem described in a
public job posting. It uses no data or knowledge from any company.

Status (2026-12-08): the PoC is complete. Real EU gallium imports (Eurostat Comext,
monthly since 2021); a supply network with a clearly marked synthetic site layer for
Germany; shock scenarios with substitution; confidential totals from synthetic companies
through two independent aggregators and an Electron owner client; news alerts and an
analyst agent built on Claude, both checked by code; sign-in, tenants, a tamper-evident
audit log, monitoring; Kubernetes with Terraform and Helm. What was left out, and why, is
in the ADRs and SPEC section 7.

**Start here:** `docs/DEMO.md` (the 5-minute demo), `docs/TOUR.md` (the code in eight
stops), `docs/ARCHITECTURE.md` (the map), `docs/adr/` (26 decisions).

## Run it

Requires Node 24, pnpm 10 and Docker.

```sh
cp .env.example .env          # local-only credentials
pnpm install
docker compose up -d --build  # postgres, keycloak (:8180), api (:3100), web (:8088), monitoring
set -a; . ./.env; set +a      # export the database URLs for host commands
pnpm seed                     # one synthetic fixture observation
cd ingest
uv run resmap-ingest comext --from 202101 --to 202609   # real data, ~1-2 min a month
uv run resmap-ingest usgs                               # production and capacity
uv run resmap-ingest synthetic                          # synthetic site layer (Germany)
uv run resmap-ingest platform-inventory                 # consented site stock from the platform stand-in
uv run resmap-ingest news data/news-demo                # news alerts (needs ANTHROPIC_API_KEY)
cd ..
open http://localhost:8088
```

Sign in with a fictional local account: `ana` / `ana-local` (analyst, demo economy
ministry), `sam` / `sam-local` (analyst, demo stockpiling agency), `adam` / `adam-local`
(admin, economy ministry). Each sees only their own body's scenario runs. Owner logins for
the owner client (one per synthetic company): `wafer-works`, `radar`, `telecom`,
`integrator`, each with password `<name>-local`.

| Address | What |
| --- | --- |
| http://localhost:8088 | Web app |
| http://localhost:8180 | Keycloak (admin console: `admin` / `admin-local`) |
| http://localhost:3300 | Grafana: dashboard "Resilience Map: API", logs, traces |
| http://localhost:9090 | Prometheus: metrics and alert rules (after changing rules: `docker compose restart prometheus`) |
| http://localhost:3201, :3202 | Aggregators A and B (owners' interface, PROTOCOL.md 7) |
| http://localhost:3400 | Corporate platform stand-in (Kotlin, synthetic inventory readings; bearer `PLATFORM_API_KEY`) |

For the Vite dev server (`pnpm --filter @resmap/web dev`, :5180) run the API on the host
with `set -a; . ./.env; set +a; pnpm --filter @resmap/api dev`; add
`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` to send its telemetry to the stack.

## On Kubernetes (kind)

```sh
pnpm kind:up               # Terraform (cluster, operators, Keycloak, monitoring), images, Helm
pnpm check:isolation:k8s   # each database reachable only from its own operator's pods
```

The web app is then at http://localhost:8090 (more in `infra/terraform/envs/kind/README.md`).
Give Docker at least 8 GB and stop the Compose stack first (`docker compose stop`): both on
one laptop starve each other.

## MCP server (analyst tools)

Read-only, audited tools for any MCP client (ADR 0024). For Claude Code or Claude Desktop:

```json
{
  "mcpServers": {
    "resilience-map": {
      "command": "pnpm",
      "args": ["--dir", "<repo>/apps/mcp", "-s", "start"],
      "env": { "RESMAP_API_URL": "http://localhost:3000" }
    }
  }
}
```

The first tool call opens a browser to sign in as an analyst (`ana` / `ana-local`).

## Analyst agent and evals

```sh
RESMAP_API_URL=http://localhost:3100 pnpm --filter @resmap/mcp ask "If China stops gallium exports, who runs short first?"
RESMAP_API_URL=http://localhost:3100 pnpm --filter @resmap/mcp eval          # live agent eval, 11 questions, about $0.80
(cd ingest && uv run resmap-ingest news-eval)   # live extraction eval, 20 items, about $0.08
```

Both need `ANTHROPIC_API_KEY` in `.env` (never committed); `ask` and `eval` sign in as the
demo analyst through the demo-only `eval-analysts` client. On every PR the recorded runs
are replayed through the same checks for free.

## Audit log

Every scenario run and opening is written to a per-tenant hash chain; the API writes each
chain's head to its log every 5 minutes (anchors, ADR 0018). Verify:

```sh
pnpm audit:verify --loki http://localhost:3101   # hashes, links and anchors
```

## Aggregators

Aggregators A and B are one service (`services/aggregator`) run as two parties, each with
its own database and network (ADRs 0020, 0021). They need the protocol keys from
`pnpm keys:dev`. B's operator issues enrolment codes to owners:

```sh
pnpm --filter @resmap/aggregator codes issue company:demo-radar-systems   # printed once
pnpm --filter @resmap/aggregator codes list
```

## Monthly data run

`pnpm ingest:monthly` loads the newest 12 published Comext months and refreshes the
synthetic layer. Eurostat republishes recent months, so each run records new vintages;
re-running the same release adds nothing. Scheduling it needs a persistent database, so it
becomes a Kubernetes CronJob with the deployment (Phase 7).

## Checks

```sh
pnpm check   # format, lint, typecheck, dependency rules, unit and database tests,
             # alert rule tests and monitoring configs (needs Docker)
pnpm e2e     # Playwright + axe (WCAG 2.1 AA) on the web app, API stubbed
```

Database tests run when `DATABASE_URL` and `DATABASE_URL_OWNER` are set, the aggregator's
when `AGGREGATOR_A_DATABASE_URL` is (all are in CI, which fails if they are missing).

```sh
pnpm owners:synthetic  # answers open requests as the synthetic companies (demo; via B's codes)
pnpm e2e:stack         # the whole loop on Compose: request, owner client, synthetic owners,
                       # deadline, total released or suppressed (about 2 minutes)
pnpm check:isolation   # each database reachable only from its own service (needs the
                       # images: docker compose build)
```

Data attribution: Eurostat Comext (CC BY 4.0); U.S. Geological Survey, Mineral Commodity
Summaries 2026 (public domain); European Commission press material (CC BY 4.0, excerpts in
the eval set). Details and licences in `docs/DATA-SOURCES.md`.
