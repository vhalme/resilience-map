# Architecture

What is built, and why it is shaped this way. Decisions are in `docs/adr/`; the map from
the job ad's technologies to their jobs here is `TECH-COVERAGE.md`; a guided reading order
is `TOUR.md`.

## Repository layout

```
apps/
  web/            React 19 + Vite + TypeScript. The analyst UI: Overview, Supply network,
                  Scenario, Alerts, Ask the owners. Semantic HTML, CSS modules, hand-written
                  SVG charts (no chart library), WCAG 2.1 AA (ADR 0013)
  api/            Node + Fastify + TypeScript. REST with zod contracts; login through a
                  backend for frontend (ADR 0016); tenants with row-level security (0017);
                  hash-chained audit (0018); signs owner requests; combines the aggregators'
                  results; runs scenarios; serves alerts
  owner-client/   Electron. The company-side app (ADR 0022): native login, inbox of signed
                  requests, answer form; the value is secret-shared, encrypted and signed in
                  the main process and never leaves it in the clear
  mcp/            MCP server with the analyst's four tools, and the analyst agent (Claude)
                  with citations checked by code; its eval (ADR 0024)
services/
  aggregator/     TypeScript (Fastify, its own Postgres), run twice as A and B by separate
                  operators (ADRs 0020, 0021). Checks requests against PROTOCOL.md 5.2,
                  stores each owner's encrypted share, posts the signed sum after the
                  deadline; B enrols and certifies owners. Imports only packages/crypto
  platform/       Kotlin + Spring Boot. Stand-in for a corporate supply-chain platform:
                  synthetic site inventory readings, released per reading with the owner's
                  consent, pulled by the ingest (ADR 0021)
packages/
  shared/         Quantity with provenance, and every API contract (zod)
  domain/         pure TypeScript: imports and concentration, network traversal and market
                  balance, re-export tracing, the weekly simulation, substitution
  crypto/         the protocol: additive secret sharing mod p, HPKE (X25519,
                  ChaCha20-Poly1305), Ed25519 signatures, canonical JSON, the audit hash
                  chain; on @noble/* and @hpke/*, no hand-rolled primitives
  db/             Kysely schema, migrations (0001-0012), typed queries
  native-login/   desktop OIDC login (RFC 8252: loopback redirect + PKCE), shared by the
                  owner client and the MCP server
ingest/           Python (uv, DuckDB): Comext, USGS, the synthetic site layer, platform
                  readings, news extraction (Claude) and its eval (ADR 0006)
protocol/
  test-vectors/   JSON vectors the crypto package, both aggregators and the owner client pass
  platform-api/   OpenAPI contract of the platform stand-in
infra/
  keycloak/       the realm: clients resmap-web, resmap-owner, resmap-mcp, aggregator-a/-b,
                  synthetic-owners and eval-analysts (demo only)
  observability/  OpenTelemetry collector, Prometheus (with alert rules), Loki, Tempo, Grafana
  helm/           charts: resmap (our services) and identity (Keycloak)
  terraform/      envs/kind (local Kubernetes) and envs/exoscale (Vienna, not applied)
compose.yaml      the local stack: postgres, keycloak, api, web, aggregators A and B with
                  their databases, platform, monitoring
scripts/          image builds, the stack e2e, isolation checks, chart and terraform checks
```

## Data and trust flow

```
 Eurostat Comext, USGS ──ingest (Python)──► postgres: observations (append-only, provenance)
 platform stand-in (Kotlin) ─consented readings─┘        │
 news items ──Claude extraction, checked by code─────────┘ (alerts; stated figures only)
                                                          │
                                      domain (pure TS): values derived on read
                                                          │
 analyst ──web (BFF cookie)──► api (OIDC, tenant, audit) ◄──── MCP tools ◄── analyst agent
                                 │        ▲
                   signed request│        │ signed {sum, count} from each aggregator
                                 ▼        │
        owner client (Electron)      aggregator A          aggregator B (other operator)
        verify signature                 ▲                      ▲
        x = sA + sB mod p                │ HPKE(sA), signed     │ HPKE(sB), signed
        encrypt + sign ──────────────────┴──────────────────────┘
```

The API never sees an individual answer; each aggregator sees only one random-looking
share. The analyst gets a total and a count, only if the count is at least k.

## Request lifecycle (C4, C8)

1. An analyst creates a request (group, figure, unit, k, legal basis, deadline). The API
   checks the group has at least k organisations, signs the request with the tenant's
   Ed25519 key, stores it with a signed invitation (who is asked, never shown to owners or
   the analyst) and audits it.
2. Aggregators poll the API for open requests and check each against their pinned list
   (PROTOCOL.md 5.2). Owners see the request in the owner client's inbox, which checks the
   signature, the pinned aggregator keys and the deadline before showing it.
3. The owner enters a value. The client splits it into two shares mod p, encrypts one to
   each aggregator (HPKE) and signs each submission with the organisation's key, which B
   certified at enrolment. Each aggregator returns a signed receipt; the client keeps both.
4. After the deadline each aggregator posts its signed sum and count. The API checks the
   counts match and are at least k, adds the sums mod p, rescales, and stores the total as
   an observation with its provenance, or marks the request suppressed.

## Evidence and values (C9, ADRs 0008, 0009, 0025)

- **Observations are append-only.** Every writer goes through `append_observation()`,
  which inserts the observation and its outbox event in one transaction; grants deny the
  application direct inserts, updates and deletes. Each observation keeps its source,
  period, received date, P10/P50/P90, unit, trust, basis and `synthetic` flag.
- **Values are derived on read** by versioned code in `packages/domain`; each derived
  Quantity names its rule as its source (`rule:concentration@1`). Any query can be made as
  of a past date. No snapshot tables (ADR 0025).
- **Outbox:** one topic, `observation.appended`; no consumer in the PoC, since nothing is
  stored that would need recomputing. A consumer can be added without changing a writer;
  the scale path is a CDC relay into Kafka (ADR 0008).
- **Every number in the API is a Quantity** (ADRs 0003, 0009); an architecture test walks
  every route's response schema and fails on a bare number. Counts travel as decimal
  strings.

## Scenario engine (C2, C3)

- The affected network is read from Postgres (markets, sites, edges, ADRs 0004, 0014),
  with the last 12 covered months of trade as the no-shock baseline (ADR 0010), traced one
  step back through EU re-exports.
- `simulate()` is a pure function, week by week in material-stage order: inflows arrive
  (cut by the shock), sites draw by the sharing rule (pro rata or priority), stock covers
  shortfalls, output feeds the next material. Low and high stock runs give the bounds.
- Substitutes are potential edges inside the run (ADR 0012), with ramps and qualification
  delays. A run is stored with its as-of date, engine version, assumptions and result, and
  audited.

## Identity, tenants, audit (C5)

- **Keycloak** realm `resmap`. The web app logs in through the API (BFF): the browser holds
  only an HttpOnly `__Host-` cookie; state-changing calls need a CSRF header. Desktop
  clients (owner client, MCP server) use the system browser with PKCE (RFC 8252).
- **Roles:** analyst, admin, owner, aggregator; claims for tenant and organisation.
- **Tenants** are government bodies; Postgres row-level security keeps their scenario runs
  and requests apart (ADR 0017).
- **Audit:** a per-tenant hash chain, written in the same transaction as the action; chain
  heads are anchored to the log stream every 5 minutes; `pnpm audit:verify` checks hashes,
  links and anchors (ADR 0018). Tamper-evident, not tamper-proof.

## LLM features (C6, C7, ADR 0024)

- **Agent:** Claude Sonnet 5.5 calls the four MCP tools (exposure, run a scenario, reopen
  a run, request totals) with the analyst's own token, so every call is authorised and
  audited as that analyst. It answers through `submit_answer`: text plus claims, each
  naming a tool call and a field. Code checks every number against the result it cites;
  a failing answer goes back once, then the agent refuses.
- **News extraction:** structured outputs into a fixed schema; code checks every quote and
  figure against the item before anything is stored; only stated figures become
  observations.
- **Evals:** recorded runs replayed on every PR, free; live evals nightly with a cost cap.

## Observability (ADR 0019)

OpenTelemetry SDKs in the Node services and the Java agent in the platform stand-in send
to one collector: metrics to Prometheus (alert rules in git, tested), logs to Loki, traces
to Tempo, dashboards in Grafana.

## Deployment (ADR 0023)

Docker Compose for development. On Kubernetes: Terraform owns the environment (kind
locally, Exoscale SKS in Vienna as an unapplied option: cluster, Calico, CloudNativePG,
the Keycloak operator, monitoring), Helm deploys our services. One namespace and one
database per operator; NetworkPolicies deny by default; an isolation test runs probe pods
to prove each database is reachable only from its own operator.

## Checks

- `pnpm check`: format, lint, typecheck, dependency rules (dependency-cruiser), unit and
  database tests (vitest, pytest), the Kotlin build and tests, alert-rule tests, chart and
  Terraform validation, the Dockerfile manifest check.
- **Architecture checks:** module boundaries (the domain is pure, the web app reaches data
  only through the API, only `packages/crypto` implements crypto, the owner client's
  window holds nothing secret, aggregators import nothing but crypto); no bare numbers in
  API responses; no route returns an individual answer; every route declares who may
  call it.
- `pnpm e2e`: Playwright with axe on every web screen (API stubbed) and the Electron owner
  client; `pnpm e2e:stack`: the whole request loop on the Compose stack.
- Protocol test vectors, passed by the crypto package, both aggregators and the client.
- LLM evals as tests (replay per PR, live nightly).
- CI in GitHub Actions; CD to kind on a tag (not yet run: no remote).
