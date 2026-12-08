# A tour of the code (for learning it in a day)

Eight stops, each: what it is, the files to read in order, how to see it run, and the
questions an interviewer is likely to ask. `ARCHITECTURE.md` is the map; this is the walk.

Set up once: `docker compose up -d --build`, then the ingest commands in `README.md`; the
web app is on http://localhost:8088 (`ana` / `ana-local`).

## 1. The one rule: every number is a Quantity

- `packages/shared/src/quantity.ts`: P10 / P50 / P90, unit, confidence 0-1, basis
  (reported / derived / inferred), `synthetic`, source, period, received date.
- `apps/api/test/architecture.test.ts`: walks every route's response schema and fails on
  a bare number. This is the "architecture check that catches agent errors" from the ad.
- `apps/web/src/QuantityView.tsx`: how a Quantity looks on screen (range, confidence, the
  synthetic marking, the evidence disclosure).
- ADRs 0003, 0009.
- *Be ready for:* why 0-1 confidence and not just a range? (They answer different
  questions: how wide, and how likely the source is right.) Why are counts strings?

## 2. Evidence: observations, append-only

- `packages/db/src/migrations/0001-evidence.ts`, `0002-idempotent-append.ts`,
  `0010-external-observations.ts`: the table, the grants, `append_observation()` with its
  outbox row in the same transaction.
- `packages/db/test/evidence.test.ts`: grants refuse direct writes; as-of queries; the
  outbox failure test (a constraint added and rolled back inside one transaction).
- `ingest/src/resmap_ingest/comext.py` and `db.py`: how real data comes in (DuckDB over
  the Eurostat bulk file, one observation per edge and month, vintages by received date).
- ADRs 0006, 0008, 0015, 0025.
- *Be ready for:* what is a vintage here, and why can't we backtest revisions? (Bulk files
  hold the latest vintage only.) Why no snapshot tables? (ADR 0025: one source per field.)

## 3. Domain: pure functions

- `packages/domain/src/imports.ts`, `concentration.ts`: EU imports by origin, HHI, shares
  as derived Quantities with their rule id.
- `network.ts`: traversal, material stages, the market balance and its flag.
- `reexport.ts`: tracing Slovakia's gallium back to China, one step.
- `simulate.ts`: the weekly engine; read the header comment first, then `simulate()`.
- `substitution.ts`: ramps and the "existing customers first" share.
- Tests next to each in `packages/domain/test/`. `.dependency-cruiser.cjs` keeps the
  domain free of I/O.
- ADRs 0004, 0010, 0012, 0014.
- *Be ready for:* walk one week of `simulate()` aloud; why pro rata vs priority; why the
  ranges are stock bounds and not P10-P90; the March 2026 shipment that drives China's
  baseline (ADR 0010).

## 4. The API: contracts, login, tenants, audit

- `apps/api/src/contracts.ts`: every route, who may call it, its schemas.
- `apps/api/src/app.ts`, then `routes/scenarios.ts` and `scenario/service.ts` (how a run
  loads the network and calls the engine).
- `apps/api/src/auth/`: the backend-for-frontend login (cookie, CSRF header), ADR 0016.
- `packages/db/src/migrations/0006-tenants.ts` (row-level security), `0007-audit-log.ts`
  and `packages/db/src/audit.ts` (the hash chain), ADRs 0017, 0018.
- See it: run a scenario in the web app, then `pnpm audit:verify --loki
  http://localhost:3101`.
- *Be ready for:* why a BFF instead of tokens in the browser; what "tamper-evident, not
  tamper-proof" means and what the anchors add.

## 5. Confidential totals: the protocol

Read `docs/PROTOCOL.md` first (it is the contract), then:
- `packages/crypto/src/`: shares mod p, HPKE, Ed25519, canonical JSON; the test vectors in
  `protocol/test-vectors/v1.json` and `packages/crypto/test/protocol.test.ts`.
- `apps/api/src/routes/requests.ts`: creating and signing a request; `aggregation.ts`:
  combining the two parties' results and suppressing below k.
- `services/aggregator/src/aggregator.ts`: the checks, storage of encrypted shares, the
  signed receipt; `poller.ts`: how it learns of requests.
- `apps/owner-client/src/main/`: `inbox.ts` (checks before showing), `answer.ts` (split,
  encrypt, sign, send), `enrol.ts`; `src/preload` and the window code (what the renderer
  can and cannot touch).
- See it: the Ask the owners screen; `pnpm e2e:stack` runs the whole loop in about two
  minutes.
- ADRs 0005, 0020, 0022, 0026.
- *Be ready for:* what does each party learn? (PROTOCOL.md 1.) What if A and B collude?
  What about one dominant firm? (The dominance rule, ADR 0026.) What stops an owner lying?
  (Nothing cryptographic; signatures make it attributable; DAP's proofs would bound it.)

## 6. The platform stand-in (Kotlin) and the site layer

- `services/platform/`: a Spring Boot service with synthetic readings and consent per
  reading; `protocol/platform-api/v1.yaml` is its contract.
- `ingest/src/resmap_ingest/platform.py`: pulls readings, maps sites, drops what has no
  consent; `synthetic.py`: the Demo companies, reconciled to real imports.
- The age rule for stock readings: `packages/domain/src/stock.ts`.
- ADR 0021, SPEC C1a, C2a.
- *Be ready for:* why take only reported readings from a corporate platform, never its
  derived data?

## 7. LLMs: the agent and news extraction

- `apps/mcp/src/tools.ts` (the four tools), `summary.ts` (what the model sees),
  `agent/agent.ts` (the loop), `agent/citations.ts` (the check: read its header).
- `apps/mcp/src/eval/cases.ts` and `grade.ts`: facts worked out from the tools at eval
  time, graded by code.
- `ingest/src/resmap_ingest/news.py` (extraction, checks, mapping to alerts) and
  `news_prompt.md`; `ingest/eval/news/items.json` (20 labelled items).
- See it: `RESMAP_API_URL=http://localhost:3100 pnpm --filter @resmap/mcp ask "..."`; `RESMAP_API_URL=http://localhost:3100 pnpm --filter @resmap/mcp eval`
  (live, about $0.80); `cd ingest && uv run resmap-ingest news-eval` (about $0.08).
- ADR 0024.
- *Be ready for:* why check citations in code rather than with an LLM judge; why Sonnet
  and not Opus (the eval); what the extraction eval's perfect first score means (too
  easy a set).

## 8. Running it: observability, Kubernetes, CI

- `infra/observability/`: the collector config, Prometheus alert rules and their tests,
  the Grafana dashboard. ADR 0019.
- `infra/terraform/envs/kind/` and `infra/helm/resmap/`; `scripts/kind-up.sh`;
  `scripts/check-isolation-k8s.sh` (NetworkPolicies proven with probe pods). ADR 0023.
- `.github/workflows/ci.yml` and `agent-eval.yml`.
- *Be ready for:* what Terraform owns and what Helm owns, and why; how a database is kept
  reachable only by its own operator.

## How it was built

`docs/PLAN.md` (phases and the log), `git log` (each commit says why), the ADRs. The
workflow: spec first, a small phase proposed and approved, tests and architecture checks
alongside, an ADR for anything a reviewer would ask "why?" about.
