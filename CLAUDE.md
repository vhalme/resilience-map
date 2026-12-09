# CLAUDE.md

Guidance for Claude Code sessions in this repository.

## What this is

A proof of concept of a **supply-chain resilience tool for European governments**, built
from public data. Vladimir (Vova) Halme is building it as a work sample for his application
to **Prewave GmbH** (Vienna), role *Principal Software Engineer, Public Sector*, a new
product Prewave is building "from zero" for the European public sector. The ad is in
`docs/posting.md`; read it first.

The PoC answers the ad's three questions for **one material (gallium) and one shock (a stop
of Chinese exports)**:

1. Which European industries and firms depend on it, and through how many steps?
2. If that supply fails tomorrow, when does the shortfall hit, and how big is it?
3. Who can make up the shortfall, and how fast?

...and shows the mechanism for the ad's hardest line, answering these questions "with data
that its owners guard closely", on **clearly labelled synthetic** company data.

It is **his own take on the problem from the ad, not a copy of Prewave's product**. Nothing
here reflects inside knowledge of Prewave.

## Read before working

1. `docs/posting.md` - the job ad, verbatim. Every design choice should trace to it.
2. `docs/CONTEXT.md` - why this exists, who sees it, timeline, how it will be presented
   (private, local only: git-ignored, may be absent).
3. `docs/DOMAIN.md` - the policy setting, users, existing tools, the gap, Prewave's assets.
4. `docs/SPEC.md` - what to build: capabilities, screens, data model, acceptance criteria.
5. `docs/ARCHITECTURE.md` - stack, modules, the confidential-data layer, identity and audit.
6. `docs/DATA-SOURCES.md` - sources, licences, what is still to verify.
7. `docs/PLAN.md` - phases and the current state. **Update it as work lands.**
8. `docs/TECH-COVERAGE.md` - every technology in the ad and its job in this design.
9. `docs/PROTOCOL.md` - the secret-sharing aggregation protocol (owner client, aggregators, API).
10. `docs/adr/` - decisions. Add an ADR for any decision a reviewer would ask "why?" about.

## How to work here (this is the work sample, so the process matters)

Prewave works **agent-first**: "coding agents write most of our code, and our engineers own
the specs, the architecture and the quality of everything that ships." This repo must show
that workflow, because the process is part of what gets presented:

- **Spec first.** Before implementing a capability, its section in `docs/SPEC.md` must be
  concrete enough to test against. Propose spec changes to Vova; he owns the spec.
- **Small phases, each approved.** Propose the next step, wait for Vova's go-ahead, then
  implement. He reviews every change and must be able to explain every decision in an
  interview, so explain the non-obvious ones briefly as you go.
- **Checks that catch agent errors**, built in from the start (these are the ad's words):
  - tests for every domain function (the graph traversal, the shock propagation, the
    aggregation thresholds);
  - architecture checks in CI (module boundaries; raw synthetic owner data never readable
    outside the confidential module; every API number carries provenance);
  - an evaluation set for any LLM extraction, run as a test.
- **Decisions in writing**: ADRs in `docs/adr/`, short.
- Commit in small, reviewable steps with clear messages. Never push to a remote unless Vova
  asks; there is none yet.

## Guardrails (do not cross)

- **No Prewave branding, name, logo or data** in the product UI or code. The README may say
  it was built as a work sample for a role; the product itself has its own neutral name.
- **Public sources only, used within their licences.** Check `docs/DATA-SOURCES.md` before
  adding a source; record the licence and attribution there. Prefer official bulk downloads
  and documented APIs. **No scraping** of sites whose terms forbid it, and no paid or
  login-only data.
- **Synthetic data is labelled synthetic** everywhere it appears: in the database (a
  `synthetic` flag), in the API, and visibly in the UI. Never present a synthetic figure as
  real.
- **Every number carries provenance** as a `Quantity` (ADR 0009, SPEC §4.1): source, period,
  received date, a P10 / P50 / P90 range, a 0-1 confidence score, a basis (reported /
  derived / inferred) and the `synthetic` flag. This is a core design principle, not a
  nice-to-have.
- **No invented facts** about real companies. A firm-level link goes in only with a public
  source cited; otherwise it stays at country level.
- Keep secrets (API keys) out of git: `.env`, never committed.

## Stack (ADR 0002, TECH-COVERAGE.md)

Goal (Vova, 2026-11-08): **use every technology the ad names, each with a real job.**

- TypeScript monorepo (pnpm): React + Vite analyst web app; Node (Fastify) API; Node
  aggregator A; MCP server + analyst agent (LLM).
- **Electron** owner client (company side): local secret sharing, encryption, signing.
- **Cryptography**: additive secret sharing to two aggregators, Ed25519, X25519 +
  XChaCha20-Poly1305, hash-chained audit log (ADR 0005, PROTOCOL.md).
- **Kotlin** (Spring Boot) stand-in for the corporate supply-chain platform: synthetic site
  inventory, reported data only, consent per reading (ADR 0021). Aggregator B runs the
  same TypeScript service as A, under another operator.
- **Python** (uv, DuckDB) ingest (ADR 0006).
- PostgreSQL; Keycloak (OIDC) for identity; OpenTelemetry, Prometheus, Grafana, Loki.
- Docker Compose locally; **Helm on Kubernetes**; **Terraform** for kind and optionally
  Exoscale SKS (Vienna); GitHub Actions CI/CD.
- Hand-written semantic HTML and CSS, WCAG 2.1 AA.

Vova's record: TypeScript, React, Node, Java/Spring, PostgreSQL, some Kotlin, Python in a
supporting role. **New to him: Terraform, Electron, applied cryptography.** In those areas
explain choices as you go, keep the code readable over clever, and use well-known
libraries (libsodium / @noble/*); never hand-roll crypto primitives, only the protocol.

## Status

2026-12-08: the PoC is complete (Phases 0-9, `docs/PLAN.md`). Every SPEC acceptance item is
ticked except the agent eval in CI, which needs a GitHub remote and the API key secret.
Left out on purpose: forecasting (ADR 0010), snapshots and conflict rules (ADR 0025), the
screens in SPEC 7. Start with `docs/DEMO.md` and `docs/TOUR.md`. Open choices for Vova: a
median instead of a mean for the scenario baseline (ADR 0010); ADR 0026 is proposed.

## Context system — how knowledge reaches a session

**What loads when.** This file, `.claude/rules/*.md` and the memory index load in every session. A
directory's `CLAUDE.md` loads when a file under it is read. Everything else — sibling docs, the
wiki, playbooks, tracks — is pulled on demand. Keep auto-loaded files inside their budgets
(`.claude/context/budgets.json`); move narrative to a pulled sibling or the wiki.

**Layers** (trust rises down the list, authority rises up it):
- **Canon** — the `CLAUDE.md` tree + `.claude/rules/`. Maintained by `/context-loop:update-knowledge`.
- **Wiki** `.claude/wiki/` — concept-level synthesis; start at `index.md` for any "how does X
  work end-to-end" question. After shipping something non-trivial: `/context-loop:wiki ingest`.
- **Tracks** `.claude/tracks/` — multi-session work; check `index.md` before non-trivial work,
  `/context-loop:track handoff` before stopping.
- **Playbooks** `.claude/knowledge/<agent>.md` — each dev agent's curated lessons;
  `/context-loop:groom <agent>` curates them.
- **Recall** — a local pgvector store of all of the above plus distilled past sessions:
  `/context-loop:recall <query>`; credit hits that helped with `--credit <ids>`.

**Engine.** The `context-loop` plugin. Each session links `.claude/context/engine` to it, so
scripts run as `node .claude/context/engine/scripts/<script>.mjs`; specs are in
`.claude/context/engine/specs/`.

**Health.** A one-line summary prints at session start; `/context-loop:context check` is the
full report with a fix command per finding. Nothing blocks.
<!-- context-loop:end -->
