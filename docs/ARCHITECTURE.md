# Architecture

First cut; refine through ADRs. Every technology in the ad has a job here; the map is in
`TECH-COVERAGE.md`.

## Repository layout

```
apps/
  web/            React + Vite + TypeScript. Analyst UI. Semantic HTML, hand-written CSS
                  (CSS modules + custom properties), WCAG 2.1 AA. Charts (e.g. ECharts),
                  graph view (e.g. Cytoscape.js)
  api/            Node + Fastify + TypeScript. REST, OpenAPI from zod schemas. Auth (OIDC),
                  tenancy, audit, request signing, combines aggregator sums
  owner-client/   Electron + React. The company-side app: login, inbox of signed requests,
                  answer form, local secret sharing + encryption + signing, submission
                  receipts. Raw values never leave the machine
  mcp/            Node MCP server exposing API endpoints as tools, plus the analyst agent
                  (LLM) that answers questions by calling them and citing provenance
services/
  aggregator/     Node + TypeScript (Fastify, its own Postgres), deployed twice as A and B
                  under separate operators (ADRs 0020, 0021). Takes requests that pass
                  PROTOCOL.md 5.2, keeps each owner's latest share encrypted, posts the
                  signed sum after the deadline; B also enrols and certifies owners.
                  Imports only packages/crypto
  platform/       Kotlin + Spring Boot (Gradle). Stand-in for the corporate supply-chain
                  platform: synthetic site inventory readings with consent (ADR 0021),
                  pulled by ingest
  worker/         Node + TypeScript. Consumes outbox events (ADR 0008): recomputes derived
                  values, refreshes live scenarios, sends notifications
packages/
  shared/         Quantity-with-provenance, Confidence, API contracts (zod)
  domain/         pure TS: graph traversal, concentration, shock propagation, substitution
  crypto/         secret sharing, Ed25519, X25519 + XChaCha20-Poly1305, hash chain
                  (libsodium or @noble/*), used by api, owner-client, aggregator-a
  db/             schema + migrations (Kysely or Drizzle), typed queries
ingest/           Python (uv, DuckDB, pandas, pytest): BACI, Eurostat, USGS loaders (ADR 0006)
protocol/
  test-vectors/   JSON vectors every aggregator deployment passes (the protocol contract)
compose.yaml      local stack at the repo root (so `docker compose up` works from there):
                  postgres, migrate, api, web now; keycloak, aggregators, worker, mcp,
                  prometheus, grafana, loki, otel-collector as they land
Dockerfile        one development-grade image build, a target per service
infra/
  helm/           one chart (or umbrella chart) for the cluster deployment
  terraform/      envs/kind (local) and envs/exoscale (optional, at-vie-1): cluster,
                  namespaces, secrets, DB, DNS
.github/workflows/ CI and CD
docs/
```

## Data and trust flow

```
public sources --ingest (Python)--> postgres (normalised, provenance)
                                         |
                               domain (pure TS functions)
                                         |
 analyst --web--> api (OIDC, tenant, audit, signs requests) <---- mcp + analyst agent
                    |            ^
        signed request          sums + counts
                    v            |
   owner-client (Electron)   aggregator A (TS)     aggregator B (same, other operator)
   verify signature              ^                      ^
   split x = sA + sB mod p       | enc(sA)              | enc(sB)
   encrypt + sign ---------------+----------------------+
```

The API never sees an individual answer. Each aggregator sees only random-looking shares.

## Events (ADR 0008)

New evidence has to flow on: a new observation changes derived values, which change live
scenarios, which may notify an analyst ("the gap shrank, now 0-5 t in week 5").

```
ingest / api / combination
   | one transaction, via append_observation()
   v
observation (append-only)  +  outbox row (event)
                                   |
                     worker: claims rows (FOR UPDATE SKIP LOCKED)
                                   |
            recompute dependents -> refresh live scenario runs -> notify
```

- **Transactional outbox.** Every writer appends observations through one Postgres function,
  `append_observation()`, which inserts the observation and its outbox event in the same
  transaction. Neither can exist without the other. Direct inserts into `observation` are
  denied by grants.
- **Outbox table:** `outbox(id, topic, key, payload_json, created_at, processed_at)`.
  Topics: `observation.appended`, `snapshot.created`, `aggregate.combined`,
  `scenario_run.completed`. `key` is the subject id, so events for one subject are handled
  in order.
- **Delivery is at least once**, so every consumer is idempotent: it records the event ids it
  has handled and skips repeats.
- **The worker** claims batches with `FOR UPDATE SKIP LOCKED`, so several workers can run
  without double work. A Postgres job-queue library (graphile-worker or pg-boss, chosen in
  Phase 0) may replace the hand-written polling.
- **Behind one interface** (`publish` / `subscribe` in `packages/shared`): domain code never
  knows how events travel.
- **Scale path: Kafka.** When volume needs it (continuous news feeds, ERP feeds from many
  owners, fan-out across services and tenants), a change-data-capture relay (Debezium's
  outbox router) streams the outbox table into Kafka topics, keyed the same way. Writers
  don't change; consumers move to Kafka behind the same interface. Not in the PoC: its data
  rates are far below what needs a broker, and the observation table already is the log.

## Key design points

- **Quantity with provenance** everywhere (ADRs 0003, 0009): range, confidence score,
  basis, `synthetic` flag, source, period, received date; an architecture test rejects bare
  numbers in API schemas.
- **Graph**: PostgreSQL only; a recursive query selects a shock's affected set, which is
  simulated in memory in `packages/domain` (ADR 0004).
- **Request signing**: the API signs requests with a government key (Ed25519); the owner
  client refuses unsigned or altered requests and shows the legal basis.
- **Submissions**: per aggregator, one HPKE-encrypted share, signed by the owner's
  certified key (PROTOCOL.md 4). One answer per owner per request; a resubmission replaces
  it.
- **Aggregators** (ADR 0020): owners send straight to each aggregator; aggregators poll the
  API for requests and post signed results, so the API never sees a submission. Each has
  its own Postgres on its own network. B certifies owner keys against one-time enrolment
  codes. Owner client and aggregators pin an aggregator list the API cannot change.
- **Combination**: API receives `{sum, count}` from both aggregators, checks counts match and
  `count >= k`, combines `sum = (sumA + sumB) mod p`, rescales, stores with provenance and
  audit. Below k: "suppressed".
- **Audit log**: append-only table; each row holds the hash of the previous row
  (hash chain); a verifier command checks the chain. Tamper-evident, not tamper-proof.
- **Identity**: Keycloak realm with two clients: `web` (auth code + PKCE) and
  `owner-client` (native app, PKCE through the system browser, RFC 8252). Roles `analyst`,
  `admin`, `owner`; tenant and organisation claims. Organisation signing keys are generated
  in the owner client and their public keys registered via the API.
- **Electron security**: contextIsolation on, nodeIntegration off, a narrow preload API;
  keys stored with the OS keychain (safeStorage); CSP; no remote content in the renderer.
- **Observability**: OpenTelemetry SDK in all Node services and the Kotlin platform stand-in
  (OTel Java agent), collector -> Prometheus (metrics), Loki (logs), Grafana (dashboards,
  alert rules: aggregator unreachable, count mismatch between A and B, ingest data older
  than N days, API error rate).
- **Agent (C7)**: MCP server with read-only tools (exposure, run scenario, list substitutes,
  get request aggregate); every tool result carries provenance; the agent's answer must
  cite it; agent tool calls go through the API, so they are authenticated and audited like
  a user's. An eval set of questions with expected tool calls and facts runs in CI.

## Checks (the ad's "specs, tests, architecture checks and monitoring")

- vitest (TS), pytest (ingest), JUnit/Kotest (aggregator B).
- Protocol test vectors run by both aggregators and by `packages/crypto`.
- dependency-cruiser: module boundaries; only `packages/crypto` implements crypto; no
  route returns per-owner data.
- Playwright end to end: analyst creates request -> owner client answers (Electron driven
  by Playwright) -> aggregate appears; plus an axe accessibility check on each screen.
- LLM eval sets (C6 extraction, C7 agent) as tests with a pass threshold.
- Events: a test that an observation and its outbox row are written together or not at all;
  a test that each consumer ignores a repeated event; an architecture test that no code
  inserts into `observation` except through `append_observation()`.
- Grafana alert rules in git.
