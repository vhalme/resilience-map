# ADR 0021: Kotlin for a corporate-platform stand-in; aggregator B in TypeScript

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08). Supersedes ADR 0007.

## Context
ADR 0007 put Kotlin into aggregator B as a second, independent implementation of the
protocol. Building aggregator A showed what that would cost (a second server with storage,
polling, enrolment and its own crypto library), and its main argument is weak: A and B must
be independent *operators* (ADR 0020), which is about who holds the keys and runs the
machines, not about the language. In practice both operators would run the same audited
software, as DAP deployments do.

The ad's line is "further languages… and the judgement to know when a different language is
the right call". A better place for Kotlin is where this product meets the world it would
really live in: a public-sector product built next to an existing corporate supply-chain
platform, written in Kotlin. What it may take from that platform, and on what terms, is a
design question a reviewer will ask.

## Decisions

1. **Aggregator B runs the same TypeScript service as A.** One codebase
   (`services/aggregator-a` becomes `services/aggregator`), deployed twice: party, keys,
   database, network and operator differ. Enrolment and certification are B's role and are
   switched on by its configuration. Independence stays where ADR 0020 puts it: separate
   operators, keys, databases and networks.

2. **Kotlin is a stand-in for the corporate supply-chain platform** (`services/platform`,
   Spring Boot, Gradle Kotlin DSL, JUnit 5). It has a neutral name, serves only synthetic
   data labelled synthetic, and exposes an API designed here. It claims nothing about how any
   real platform works; DOMAIN.md cites what such platforms publicly offer (customers
   uploading inventory, bills of materials and alternative sources).

3. **We take only reported data the platform alone holds, never its derived data; first and
   only: site inventory.** Risk scores, supply links inferred from trade records and events
   extracted from news are the output of models we cannot inspect, and every number a
   ministry uses must trace back to who said it (ADR 0003, 0009). Where we need inferences,
   we make them from public sources ourselves (C6). Inventory is the one input of the shock
   model that is assumed today (stock per site, low and high bounds, SPEC C2), no public
   source has it, and a platform whose customers upload stock levels for their own planning
   does. **The platform is optional**: every scenario runs without it; a site with a reading
   uses it, every other site keeps the bounds, and the screen says which is which.

4. **The resilience map pulls, through ingest.** `resmap-ingest platform-inventory` polls
   `GET /v1/inventory-readings?after=<cursor>` and is idempotent by reading id. All external
   data keeps entering through `ingest/` (ADR 0006), and the government side opens every
   connection, as with the aggregators (ADR 0020).
   *Rejected:* the platform pushing into the API (an inbound endpoint from a commercial
   system into a government one, for latency nobody needs: stock changes over days); Kafka
   between the two (ADR 0008: later, if ever).

5. **A narrow contract in the platform's terms; ingest translates.** The platform does not
   send our observations. It sends inventory readings in its own terms: its site id,
   material, quantity, unit, as-of date, the reporting company, and the consent. Ingest
   translates them (an anti-corruption layer):
   - sites through **an explicit mapping we hold** (platform site id -> our node), reviewed,
     never matched automatically: matching is itself inference;
   - the **source is the reporting company** (source kind `company`), with the platform
     recorded as the channel it came through; trust follows our rules for company reports,
     not a value the platform sends;
   - basis `reported`, period = the as-of date, received date = when we fetched it.
   Otherwise our schema (node ids, ranges, trust scale) would become another organisation's
   contract, and a modelled figure labelled "reported" by the platform would enter unseen.
   The contract is an OpenAPI document with example responses
   (`protocol/platform-api/v1.yaml`): the Kotlin tests check the platform's responses against
   it, the ingest tests read the examples, so either side breaking it fails its own CI.
   Access in the PoC is a bearer key per consumer from `.env`; in production, mutual TLS or
   client credentials from the platform's identity provider.

6. **Only readings with consent for this deployment cross (option b).** Our observation log
   has no access control per row: every tenant, and the analyst agent, can read every
   observation. So a reading enters only if the company consented to its use by the public
   sector in this deployment; the consent reference is stored with the observation and shown
   wherever the figure is. Readings without consent are dropped and counted, never stored; a
   test checks none reaches the database.
   *Not now:* (a) an access scope per observation, enforced by row-level security, so a
   company can share with one ministry only: the production answer, but it touches every
   query and the as-of logic; (c) totals only, through the confidential aggregation (the
   platform answering a request as an owner for its consenting customers): safest, but loses
   stock per site, which is why inventory is wanted.

7. **Stock is a level at a date, and it ages.** Each reading is one observation "stock at
   site X as of D". As it ages, its **range** widens (with the square root of its age) and
   after 13 weeks it is no longer used; its confidence stays the reporter's trust, since the
   figure was right when reported and ADR 0009 keeps precision and likelihood apart (SPEC
   C2a; revised 2026-12-08 from "trust falls with age"). A scenario run shows the date of
   every reading it used. Open, to be decided before
   production: what withdrawing consent does to an append-only log (stop using the figure
   from then on and keep it for audit, or purge it and give up exact reproduction of older
   runs).

8. **Synthetic content stays synthetic.** The platform's customers are some of the "Demo"
   companies of SPEC C1a: some sites with consented readings, one without consent (to
   exercise decision 6), and the rest not customers at all. Every reading is flagged
   synthetic in the feed, the database, the API and the UI. The generator is deterministic
   from a fixed seed, with readings dated over recent weeks. No database in the stand-in.

## Consequences
- Kotlin has a job a reviewer can follow: the language of the platform side, TypeScript of
  the new product. The interesting part is the boundary (decisions 3, 5, 6), the same
  question as the confidential aggregation: whose data, and on what terms.
- The first reported stock in the model: Time to Survive for a site with a reading rests on
  that company's figure, not on our bounds.
- One aggregator codebase instead of two: less to build, review and defend.
- Lost: the proof that PROTOCOL.md can be implemented from the document alone. The test
  vectors are now generated by the same TypeScript that must pass them, so an error in our
  canonical form or message layout would be baked into both; the primitives remain checked
  against the RFCs' own vectors. A second implementation (or DAP, ADR 0020) is the answer
  in production.
- A JVM build in CI stays, now for the platform stand-in.

## Alternatives
- Keep ADR 0007 (Kotlin aggregator B): most Kotlin, highest cost, weakest reason.
- A small Kotlin verifier of the test vectors: keeps the independent check of the spec, but
  is Kotlin for its own sake and models nothing in the product's world.
- Risk events from the platform: rejected under decision 3 (its media screening is derived).
- The platform sending observations in our schema: rejected under decision 5.
- No Kotlin: cheapest; drops the platform's language and the integration question.
