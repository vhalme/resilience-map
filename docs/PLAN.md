# Plan

Each phase: propose, Vova approves, implement in small commits, check, update this file.
Ordered so the gallium scenario works end to end early; every ad technology lands by
Phase 7 (see `TECH-COVERAGE.md`). Phases 4-6 can run as parallel agent sessions once the
protocol and test vectors are fixed.

## Phase 0 - Skeleton

- [x] pnpm workspace: apps/{web,api}, packages/{shared,db}; TS strict, ESLint, Prettier,
      vitest; `pnpm check`. `domain` and `crypto` start with their first code (Phases 1
      and 4); their dependency rules are already in place
- [x] Docker Compose: postgres, migrate, api, web; `pnpm seed`
- [x] `Quantity` with provenance in `shared`; architecture test: no bare numbers in API
      schemas, every route has a contract; dependency-cruiser boundaries
- [x] Evidence layer started early: append-only `observation`, `outbox`,
      `append_observation()`, grants, as-of query; tested against Postgres
- [x] GitHub Actions: `pnpm check` with Postgres, e2e, image builds (actionlint-clean; not
      yet run on GitHub, no remote)
- [x] Web: one page, one fixture number with range, confidence, synthetic label, tooltip
      and evidence panel; base CSS (custom properties, semantic layout); Playwright smoke
      test with axe
- [x] Decide ADR 0004 (graph storage)
- [x] Accept ADRs 0005-0007 or revise; write ADRs 0010-0014. 0005 accepted, 0007
      superseded by 0021; 0010 (no forecasting), 0011 (owner data per field), 0012
      (substitution), 0013 (interface), 0014 (supply network) written 2026-12-08

## Phase 1 - Real data, C1 exposure

- [x] Verify HS/CN codes and licences; update DATA-SOURCES.md. Result: only EU CN
      8112 92 89 isolates gallium; BACI out of Phase 1 (ADR 0015)
- [x] `ingest/` in Python (uv, DuckDB, py7zr, psycopg, pytest, ruff): Comext loader,
      monthly, received date = Eurostat publication date; writes only through
      `append_observation()`; in `pnpm check` and CI
- [x] Idempotent appends (migration 0002), so loaders can re-run
- [x] USGS production per origin market (transcribed from the public-domain PDF;
      ScienceBase blocks automated clients)
- [x] Domain: concentration (top share, HHI) with provenance; tests
- [x] Domain + API: imports into a market by origin per month, as of a date; EU = imports
      from outside the EU; coverage so "no data" is never shown as zero
- [x] Overview screen (real data): monthly imports by origin since 2021, policy events,
      month detail with HHI and sources; keyboard, table view, axe clean
- [x] Synthetic site layer for Germany (C1a), reconciled with real imports (60% placed)
- [x] Supply-network screen with evidence panel: active edges only, layout by material
      stage, balances only for markets fully in view, flows' observations and vintages
- [x] Monthly Comext run as one command (`pnpm ingest:monthly`, `--latest 12`); scheduled
      as a Kubernetes CronJob in Phase 7, since it needs a persistent database

## Phase 2 - C2 shock, C3 substitution

- [x] Pure weekly shock simulation with stock cover and sharing rules; one test per C2
      acceptance criterion
- [x] Scenario runs from the stored network (12-month mean baselines, unattributed buyers
      as pseudo-sites, low/high stock bounds), stored and reproducible (tested)
- [x] Re-exports within the EU: option B, one-step tracing by each member's own imports
      (default on; direct-only for comparison)
- [x] Substitution (C3): spare and idle capacity (USGS), share by existing customers or
      demand, ramp-up, qualification, Time to Recover, gap with/without; tests
- [x] Scenario screen: assumptions as a form, run stored with its own address (reopens the
      run), timeline with play, flow by step (bars), Time to Survive / Recover per site,
      gap curve per material with band and without-substitutes line, assumptions and limits
      listed; Playwright + axe

## Phase 3 - C5 identity, audit, monitoring

- [x] Keycloak in compose; realm export in git; web login (PKCE) through the API as a
      backend for frontend (ADR 0016); roles, tenant (2026-12-06)
- [x] Tenants with Postgres row-level security on scenario runs (ADR 0017) (2026-12-06)
- [x] Hash-chained audit log per tenant, anchors in the log stream, `pnpm audit:verify`;
      tests incl. tampering as the owner (ADR 0018) (2026-12-06)
- [x] OpenTelemetry in api; collector, Prometheus, Loki, Tempo, Grafana in compose; first
      dashboard and alert rules in git, rules tested with promtool (ADR 0019) (2026-12-06).
      Aggregator alerts and the aggregation-status panel follow in Phase 5.

## Phase 4 - Protocol and crypto core

Decisions 2026-12-06 (ADR 0005 revised and accepted): HPKE (RFC 9180) for shares; shares
bound to request, owner, party and submission; aggregator B certifies owner keys (eIDAS
seals as the production answer); keyed contributor fingerprint shared by A and B only.

- [x] `packages/crypto`: field and shares, canonical JSON, Ed25519 signing, HPKE (checked
      against the RFC 9180 and RFC 8032 test vectors), protocol messages, combination
      (2026-12-06)
- [x] PROTOCOL.md v1 (2026-12-06)
- [x] Test vectors generated deterministically and committed; a test fails if they change
      (2026-12-06)
- [x] API: analysts create requests; the API signs them and the invitation with the
      tenant's key (decision 5, 2026-12-06); audit rows; refuses groups smaller than k and
      k below 3; public key directory (2026-12-06)
- Moved to Phase 5: owner key certification lives in aggregator B, not in the API.

## Phase 5 - Aggregators (parallel sessions possible)

Decisions: ADR 0020 (topology, separate databases, enrolment codes, `K_AB` derived per
request, pinned aggregator list); ADR 0021 (2026-12-08): B runs the same TypeScript
service as A under another operator, superseding ADR 0007 (Kotlin B).

- [x] Docs: ADR 0020, ADR 0007 accepted, PROTOCOL.md (aggregator list, `K_AB`,
      enrolment, checks 5.1-5.4, HTTP interface)
- [x] `packages/crypto`: aggregator list checks, `K_AB` derivation, enrolment; vectors
      regenerated with request negatives
- [x] API: `aggregator` role and service accounts; `GET /api/aggregation/requests`,
      `POST /api/aggregation/results`; combination with k suppression, stored and audited;
      tests: no route returns individual answers. The combined total is a synthetic
      Quantity on the request (`aggregate`), and stays there: it is not written to the
      shared observation log (ADR 0022 decision 7, 2026-12-08)
- [x] aggregator-a (Node, `services/aggregator-a`): own Postgres (`aggregator-a-db`,
      host port 5438) on its own network; refuses to start with keys the list doesn't
      name; polls with client credentials, takes requests that pass PROTOCOL.md 5.2;
      `POST /v1/submissions` with receipts; stores the HPKE ciphertext, not the share;
      after the deadline stores the signed result and deletes the submissions in one
      transaction, then posts until the API has it. Passes the vectors on memory and
      Postgres; storage test finds no value or share in the clear; race test (submission
      vs close); dependency rules: imports only `packages/crypto`, only `src/postgres`
      talks to its database (2026-12-08). Container in compose; the stack-level run waits
      for the owner client
- [x] aggregator B: `services/aggregator-a` became `services/aggregator`, run as A or B
      (`AGGREGATOR_PARTY`; keys, database, network from configuration); B holds the
      certification key and A refuses to start with it; enrolment (PROTOCOL.md 5.3):
      signature checked before the code, code used and certificate recorded in one
      statement and transaction, one answer for every failure, limit per address;
      `codes issue|list` CLI. Both parties pass the vectors; their results combine to the
      vectors' total; a race test gives one certificate per code. B in compose with its own
      database (host port 5439) and network (2026-12-08)
- [x] Compose: each database on a network only its own service joins (the API's too);
      `scripts/check-isolation.sh` probes by name and IP from one-off containers, with
      controls, in CI. Aggregators send OpenTelemetry (heartbeat, polls, submissions and
      results by outcome, enrolments; never ids or values) and the API counts combinations
      by status; alerts AggregatorDown, AggregatorCannotReachApi, AggregatorResultRefused,
      AggregationNotCombined with promtool tests; dashboard panels; AggregatorDown fired
      live. Also fixed: an idle database connection dying (Postgres restart) ended the
      process, in the API and the aggregators (2026-12-08)

## Phase 5b - Corporate platform stand-in (Kotlin), site inventory

Decisions: ADR 0021 (2026-12-08): reported data only, never derived; inventory first and
only; pulled by ingest; a narrow contract translated on our side; only readings with
consent for the deployment cross.

- [x] SPEC C2a: the platform contract, ingest with the consent rule, the age rule (range
      widens with the square root of age, cut-off at 13 weeks, confidence unchanged),
      per-site bounds in runs; table 4.4 lets site stock cross named with consent
      (approved 2026-12-08)
- [x] `protocol/platform-api/v1.yaml` (OpenAPI 3.1) with example responses
- [x] `services/platform` (Kotlin 2.4, Spring Boot 4.2, Gradle 9.9 wrapper with pinned
      checksum, JUnit 5): deterministic synthetic readings from a seed, keyset cursor,
      bearer key compared in constant time; tests check the contract's examples and live
      responses against it, with a control that broken responses are caught; in
      `pnpm check` and CI; Compose service on its own network, host port 3400
      (2026-12-08). Telemetry for it is not wired yet
- [x] `resmap-ingest platform-inventory`: consent checked first, then the reviewed site
      mapping (`ingest/mappings/platform-sites.csv`), then units; source = the reporting
      company via the platform; migration 0010 adds `consent_ref`, `external_id` (a reading
      is stored once however often fetched) and `ingest_cursor` (one transaction per page
      with its cursor). Tests: the contract's examples, consent first, and against Postgres
      that nothing unconsented is stored and a re-read adds nothing. Live: 11 readings for
      plant A stored, 22 dropped (2026-12-08)
- [x] Scenario engine and API (`scenario-engine@2`): rule `stock/site@1` in the domain
      (pure, tested); sites with a reading start from it with their own low and high bounds,
      the rest keep weeks of cover x 0.7 / 1.3; each site's `initialStock` says reported
      (reading date, age, consent) or assumed (and why). Live, China stop for Germany:
      plant A from its reported 770 kg runs short in week 13 (10-15), plant B on the
      assumption in week 9 (6-16); as of 2027-03-15 plant A's reading is too old and it
      falls back, saying so (2026-12-08)
- [x] Screens: under each site in "When it hits", reported stock (amount, range, count
      date, age, consent, source marked synthetic) or assumed stock (weeks of cover, and why a
      reading was not used); Time to Survive says which it rests on; the assumptions list
      the rule and the sites with reported stock. Unit tests for the wording, Playwright +
      axe; checked live as ana (2026-12-08)
- [x] Display flaw (from Phase 2): a site short only in the low-stock run read "Short
      from week 52 (range 24–52)"; it now says the central run has no shortfall and when
      the low run does (tested helper) (2026-12-08)
- [x] Monitoring the platform from our side, not its servers (another organisation's):
      gauge of the newest reading received through it, alert PlatformReadingsStale after
      8 days (promtool test), on the dashboard (2026-12-08)

## Phase 6 - Owner client (Electron)

Decisions: ADR 0022 (2026-12-08): inbox from the API filtered to the organisation, never
the invitation; owners log in as their organisation (loopback + PKCE); key in the OS
keychain, certified by B with a one-time code; everything that matters in the main
process; tests stubbed and full stack; synthetic owner generator.

- [x] SPEC C8 rewritten, ADR 0022 (2026-12-08)
- [x] API: four `owner` users in Keycloak (one per synthetic company, `organisation` =
      owner id) and the public client `resmap-owner` (loopback redirect, PKCE);
      `GET /api/owner/requests` through `owner_requests()` (migration 0011): requests
      inviting the caller's organisation, never the invitation. Tests in the API and
      against Postgres; live: the desktop flow by hand (loopback on an arbitrary port, code
      + verifier, no secret) gives radar's token, whose inbox holds the GaAs request
      (2026-12-08)
- [x] `apps/owner-client` (Electron 45, electron-vite 6, electron-builder 26, React):
      main process holds config, login (system browser, loopback listener, PKCE, refresh),
      the key (safeStorage, never written in the clear) and enrolment with B (certificate
      checked against the pinned list before it is kept); the window gets status, sign in
      and enrol over a sandboxed preload, CSP without network. Fully bundled, so the
      packaged app has no node_modules. Tests: 16 unit (login against a fake IdP, key
      store, enrolment against a B stand-in that really certifies); Playwright on the
      built and on the packaged app (no Node in the window, only the preload's functions,
      network blocked, no new windows); `pnpm --filter @resmap/owner-client e2e:live`
      against the stack: real Keycloak login and real enrolment at B (2026-12-08).
      Unsigned macOS build (no Developer ID): signing and notarisation for a release
- [x] Inbox (5.1 checks against the pinned keys; issuer named by the pinned key; legal
      basis, unit and maximum, deadline, what will be published), answer (scale, split,
      encrypt, sign, send to A and B in the main process; receipts verified against the
      listed keys and kept; told to send again if only one aggregator took it). Tests: the
      request vectors; every outgoing byte captured with aggregators running the real 5.4
      checks, no value or share in any encoding; forged receipts; invalid answers send
      nothing. Live (`e2e:live`): radar signs in, enrols, answers the GaAs request; A and B
      each hold one ciphertext (2026-12-08)
- [x] Synthetic owner generator (`pnpm owners:synthetic`): signs in as the synthetic
      companies (password grant on a demo-only client), enrols with codes from B's CLI and
      answers through the owner client's own modules, made-up values flagged synthetic.
      `pnpm e2e:stack` on Compose with `compose.e2e.yaml` (30-second minimum lead, 2-second
      polling, B's limit raised): analyst asks twice, the Electron app answers both as
      radar, the generator answers one as the two other companies; after the deadline one
      total is released (3 answers, the exact sum) and one suppressed (1 answer < k = 3);
      1.5 minutes; CI job (2026-12-08)

## Phase 7 - Deployment (Kubernetes, Terraform, CD)

Decisions: ADR 0023 (2026-12-08): Terraform owns the environment, Helm our applications;
one namespace and one CloudNativePG database per operator, default-deny NetworkPolicies
enforced by Calico; official operators and charts, not Bitnami; secrets from `.env` on
kind, local state; Exoscale code only; CD to kind inside CI on a tag; Terraform kept
OpenTofu-compatible.

- [x] ADR 0023 (2026-12-08)
- [x] Helm chart `infra/helm/resmap`: api (migrations in its init container), web,
      aggregator A and B from one template in their own namespaces, platform stand-in,
      monthly ingest CronJob (new Python image), a CloudNativePG cluster per operator,
      default-deny NetworkPolicies with the allowed paths; NodePorts on localhost (ADR 0023
      revised). `pnpm check:chart`: helm lint --strict, render, kubeconform with the CRD
      catalogue (31 resources valid); `scripts/build-images.sh` (2026-12-08)
- [x] Terraform `envs/kind`: cluster (no default CNI, localhost ports), Calico (CRDs as a
      manifest: too big for a Helm release), CloudNativePG, the Keycloak operator (all four
      CRDs of 26.8.2) and Keycloak with the realm (`infra/helm/identity`), Prometheus /
      Loki / Tempo / Grafana / collector from the Compose configuration, namespaces and
      secrets from `.env`; step-by-step README (2026-12-08)
- [x] `pnpm kind:up` (`scripts/kind-up.sh`): from nothing to a running stack in one
      command (cluster first, then the rest: providers need its address). Live: every
      endpoint healthy, Ana signs in at localhost:8090, aggregators poll the API in the
      cluster, the monthly CronJob loaded 12 Comext months from Eurostat;
      `pnpm check:isolation:k8s`: 11 probes, each database reachable only from its own
      operator's pods (2026-12-08)
- [x] CI: Terraform fmt/validate in `pnpm check`; images pushed to GHCR from main; on a
      tag, kind deploy with health and isolation checks (2026-12-08; not yet run on GitHub,
      no remote)
- [x] Terraform `envs/exoscale` (SKS pro, 3 nodes, at-vie-1): code only, validated; what is
      billed listed, prices left to Exoscale's calculator; shared module and public access
      noted as the next step (2026-12-08)

## Phase 8 - LLM: analyst agent and alerts

Decisions: ADR 0024 (2026-12-08): Claude Sonnet 5.5 (revised from Opus 5.5) with the refusal fallback; MCP server
over stdio with read-only tools under the analyst's token; the agent loop in our process
(SDK tool runner); citations checked by code; evals deterministic per PR and live on
main/nightly with cost recorded; Commission press releases as the news source.

- [x] ADR 0024, SPEC C7 tools and answer structure (2026-12-08)
- [x] `apps/mcp`: MCP server over stdio (official SDK 1.32): `import_exposure`,
      `run_shock_scenario`, `scenario_result`, `request_aggregate`, every number a Quantity
      with provenance, scenario runs summarised (no week arrays); calls with the analyst's
      token (RESMAP_API_TOKEN, or a browser login on the public client `resmap-mcp`); the
      desktop login moved to `packages/native-login`, shared with the owner client; a
      demo-only `eval-analysts` client for non-interactive evals. Tests through a real MCP
      client and server; live as Ana over stdio: EU exposure, the China-stop run, her
      requests (2026-12-08)
- [x] Analyst agent (`apps/mcp/src/agent`): Claude Sonnet 5.5 over the MCP tools, answers
      through `submit_answer` (text + claims); a citation check in code (every number cited,
      each claim matching its tool result, no marker without a number) sends a failing
      answer back once, then refuses. `pnpm --filter @resmap/mcp ask "..." [--record f]`.
      Per-PR replay of a recorded live run plus a scripted model for retry and refusal
      (2026-12-08)
- [x] Live agent eval (`pnpm --filter @resmap/mcp eval`): 11 questions, graded by code
      (expected tool calls with defaults applied, facts in the text, forbidden claims such
      as an invented cause or a price, figures rounded, the citation check). Pass mark 90%.
      2026-12-08 on Sonnet 5.5: 10/11, $0.82 a run; the failure was a checker defect (counts
      sent as strings), fixed with a test after the run. Opus 5.5 on a question Sonnet
      failed: passed, at twice the cost. Results in `apps/mcp/eval/results/`. Total eval
      spend so far about $3.90 of $5.
- [x] Agent eval facts worked out from the tools at eval time (an oracle of direct calls, no
      model), so the eval checks faithfulness to whatever data is loaded; re-grading the
      saved run against the derived facts gave the same verdicts as the hand-written ones.
      `.github/workflows/agent-eval.yml`: main, nightly and by hand; skipped without the
      `ANTHROPIC_API_KEY` secret; stack test, ingest, then the eval with a $1.50 cap.
      Not yet run on GitHub (no remote) (2026-12-08)
- [x] C6 extraction (`ingest/src/resmap_ingest/news.py`): Sonnet 5.5, effort low, structured
      outputs; code checks each event (verbatim quote, figures in the quote, dates in the
      text) and maps it to an alert, plus an observation only for a stated figure. Eval set
      `ingest/eval/news/items.json`: 20 labelled items, 14 synthetic and 6 verbatim
      Commission excerpts (CC BY 4.0). First live run: relevance 20/20, F1 1.00, figures and
      dates exact, $0.075 (`resmap-ingest news-eval`); per PR the recording is re-scored
      through the checks. A perfect first score suggests the set is too easy: harder items
      next (2026-12-08)
- [x] C6 storage (migration 0012: `news_item`, append-only `alert`; a stated figure through
      `append_observation()`), `resmap-ingest news <dir>`, `GET /api/alerts` (figures as
      Quantities), the Alerts screen, Open as scenario (gallium export restrictions only),
      e2e and axe tests; shares now read as percentages everywhere. Live: 6 demo items ->
      4 alerts (the denial and the rare-earths speech gave none) (2026-12-08)

## Phase 9 - Polish

- [x] docs/DEMO.md: 5-minute demo script; docs/TOUR.md: the code in eight stops;
      ARCHITECTURE.md and README rewritten to what is built (2026-12-08)
- [x] Spec audit: every acceptance item checked against the test bodies; tests added where
      code existed untested; C9 snapshots and C10 forecasting descoped (ADRs 0025, 0010);
      SPEC screens reconciled; Ask the owners screen built; market-balance flag
      (2026-12-08)
- [x] ADR 0026 (proposed): production options for confidential aggregation (DAP, TEE, MPC,
      data-space federation) and the dominance-rule limitation
- [ ] Optional, not planned: differential privacy on aggregates (ADR 0026)

## Log

- 2026-11-08: repository initialised with docs (context, domain, spec, architecture, data
  sources, plan, ADRs 0001-0003).
- 2026-11-08: design extended to use every technology in the ad (TECH-COVERAGE.md):
  Electron owner client with two-server secret sharing (ADR 0005), Python ingest (0006),
  Kotlin aggregator B (0007), Keycloak, OpenTelemetry/Prometheus/Grafana, Helm, Terraform
  (kind + optional Exoscale Vienna), MCP analyst agent. PROTOCOL.md drafted.
- 2026-11-27: design dialog on the study notes; SPEC §2-7 rewritten (markets and sites,
  observations and versioned rules, 0-1 confidence and P10/P50/P90 ranges, vintages,
  forecasting with backtests, owner data per field, substitution with qualification,
  three-view interface). ADR 0004 decided; ADRs 0008 (outbox, Kafka later) and 0009 (values)
  added; ADR 0003 superseded in part. Interactive mockups on a design canvas.
- 2026-11-27: Phase 0 skeleton on branch `phase-0-skeleton`. TypeScript pinned to 6.0
  (typescript-eslint supports < 6.1). Open: ADRs 0005-0007 and 0010-0014.
- 2026-11-27: Comext CN 8112 92 89 loaded 2021-01 to 2026-09 (one vintage, release of
  2026-11-13; coverage recorded for every month). EU imports from outside the EU: China
  158 t over the period, of which 52 t after licensing began (Aug 2023) - licensing did not
  stop the flow; in Sep 2026 China was 1.3% (Russia 55%, Taiwan 32%, Japan 11%). Monthly
  series are lumpy (intermittent), as anticipated in SPEC C10.
- 2026-11-27: first real scenario (China stops, Germany): over the last 12 months
  Germany's largest gallium supplier was Slovakia (208 kg/week, likely re-exported Chinese
  metal), ahead of China (149). Cutting only direct Chinese imports understates the shock;
  decision needed on how to treat re-exports within the EU.
- 2026-11-27: re-export tracing (option B): Germany's exposure to a China stop rises from 31%
  to 44% of its gallium supply; synthetic plants run short from week 9 instead of 13.
- 2026-11-27: substitution on real data (China stop, re-exports traced, 52 weeks): spare
  capacity in Japan and Russia cuts Germany's gallium gap from 212 to 81 kg/week from about
  week 12, but does not close it within a year; idle capacity restarts only from week 26.
- 2026-12-08: Kotlin moved from aggregator B to a corporate-platform stand-in (ADR 0021):
  A and B need independent operators, not languages. From the platform we take only site
  inventory reported by its customers with consent, never its derived data.
- 2026-12-08: Phases 8 and 9 done. Agent and news extraction with code-checked citations
  and evals (Sonnet 5.5; agent 10/11, extraction 20/20 and F1 1.00; total eval spend about
  $4). Forecasting and C9 snapshots descoped. Finding: China's scenario inflow is driven by
  one 6,110 kg shipment in March 2026 (ADR 0010); a median baseline is an open choice.
  Every SPEC acceptance item ticked except the agent eval in CI (needs a GitHub remote).
