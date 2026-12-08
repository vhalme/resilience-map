# Spec

Owner: Vova. Agents propose changes; he approves. Each capability has acceptance criteria
that tests are written against.

Working name of the product: **Resilience Map** (neutral; no Prewave branding).

## 1. Users and the one scenario

Primary persona: an analyst in a national economy ministry or a Commission DG, preparing a
briefing after news that China will stop gallium exports.

The scenario the PoC must run end to end:

> "If gallium exports from China stop tomorrow, which EU industries and firms are exposed,
> through how many steps, when does the shortfall hit, and who else can produce it, how
> much and how fast?"

## 2. Design principles

1. **Observations, not facts.** The system stores evidence: immutable observations, each
   with a source. Every value shown is derived from them by a versioned rule, and the
   analyst can open any value to see the observations and the rule behind it.
2. **Every number is a `Quantity`** (§4.1): a P10 / P50 / P90 range, a unit, a confidence
   score from 0 to 1, a basis (`reported`, `derived`, `inferred`), a `synthetic` flag, a
   source, the period it describes and when it was received. The UI shows the range and
   confidence on every number, and the rest in an evidence panel.
3. **Uncertainty is shown, never hidden.** Results are bands, not single numbers. Low
   confidence is drawn visibly (faded or hatched). The unattributed part of each market (the
   flow no known site accounts for) is shown as a number: where the map is blind.
4. **Rules are chosen by the cost of being wrong.** Where overstating would mislead in a
   crisis (free capacity, ramp-up time), rules take the pessimistic end and say so.
5. **Synthetic is always visible.** Synthetic values are flagged in the database and API,
   styled distinctly and labelled in the UI, whatever their confidence.
6. **Aggregate-only for confidential owner data.** No single owner's confidential answer is
   ever returned by the API or stored outside the aggregators (C4).
7. **Reproducible scenarios.** A scenario run stores its data snapshot (an as-of date and
   rule versions), forecast run, engine version and assumptions, so it can be computed again
   with the same result.
8. **History is kept.** Because observations keep their received date, the data as known on
   any past date can be rebuilt: briefings can be reproduced, and forecasts are tested only
   on what was known at the time.
9. **Every query audited.** Who asked what, when, under which data snapshot, and which owner
   requests contributed.

## 3. Capabilities

C9 (evidence and derived values) and C10 (forecasting) are the foundation the others run on.

### C1. Exposure: "who depends on it, through how many steps?"

Input: a material (start: gallium). Output: the supply network for gallium and its
downstream steps (GaAs wafers, RF amplifiers), per §4.3.

- **Country level, real data:** one market per material and country, origin countries
  included. For gallium: EU imports by member state and origin, monthly, from Eurostat
  Comext CN 8112 92 89 (the only code that isolates gallium; ADR 0015); production per
  origin market from USGS. Flows between non-EU countries, gallium scrap and the downstream
  steps have no gallium-specific trade code and are not taken from trade data.
- **Site level, synthetic in the PoC:** fictional sites and companies drawing from and
  supplying national markets, flagged synthetic. In the product, these come from owners.
- **Steps** are joined by the material graph (`input_to`, with coefficients).
- Show, per market and month:
  - import dependency by origin; concentration (top supplier's share, HHI);
  - the market balance: imports, output, draws by known sites, and the unattributed
    residual;
  - the step count from the shocked material to each site.

Acceptance:
- [ ] For a chosen month, EU imports of gallium (CN 8112 92 89) by origin sum to the
      total in the raw Comext file (test against the file).
- [ ] Concentration metrics computed and unit-tested on a fixture.
- [ ] Market balance holds for every market and month (imports + output = draws by known
      sites + unattributed + change in stock); a market where known draws exceed supply is
      flagged (test).
- [ ] Traversal covers 3 steps (gallium -> GaAs wafers -> RF amplifiers), downstream and
      upstream, with cycle detection (test on a fixture with a cycle).
- [ ] Every value on screen opens an evidence panel: its observations, rule version,
      range, confidence, basis.

#### C1a. Synthetic site layer (PoC)

Stands in for the site detail owners would provide (§1 of the design notes; real in the
product). Generated deterministically by `resmap-ingest synthetic`, flagged `synthetic`
everywhere, and **reconciled with real data**:

- **Germany only**, three material steps: gallium -> GaAs wafers -> RF amplifiers.
- **Companies and sites:** "Demo Wafer Works" with two plants (A, B; semiconductors), "Demo
  Radar Systems" (defence), "Demo Telecom Devices" (telecom equipment; makes amplifiers),
  "Demo Base Station Integrator" (telecom networks). Names start with "Demo"; no real
  places or companies.
- **Markets:** Germany's gallium market is real (Comext). Germany's wafer and amplifier
  markets exist as nodes, but their flows are synthetic (no gallium-specific trade code).
- **Volumes** are gallium content, kg/month, for the last 12 loaded months. Sites draw a
  fixed share of the **12-month average** of Germany's real gallium imports (plant A 35%,
  plant B 25%), so known draws place 60% and the rest stays unattributed. Monthly imports
  are lumpy, so in a given month draws can exceed imports: the difference is stock, shown
  as such, never hidden.
- Downstream: plants' wafer output = their gallium draws (content basis, no yield loss);
  wafer market draws: radar 40%, telecom 35%; amplifier market draws: integrator 60%.

Acceptance:
- [ ] Re-running the generator changes nothing (idempotent).
- [ ] Known draws on Germany's gallium market over the 12 months sum to 60% of its real
      imports over the same months (test against the database).
- [ ] Every generated row and observation is `synthetic`; no generated name lacks "Demo".

### C2. Shock simulator: "if it fails tomorrow, when does it hit and how hard?"

Input: a shock (trade edges from an origin market set to zero, or reduced by x%, from week
0, for a duration), plus assumptions: the sharing rule, stock per site (synthetic), and the
forecast run used as the no-shock baseline.

Model, week by week over a horizon (default 26 weeks):
- Each market's supply = its inflows that week. When supply is below draws, the **sharing
  rule** decides who gets what: `pro_rata` (every buyer loses the same share) or
  `priority` (priority sectors first, the rest share what is left).
- Each site uses what it receives plus its own stock, up to its normal consumption. What is
  missing is its shortfall.
- A site's output is limited by its scarcest input (input coefficients from the material
  graph), so a loss travels to the next step.
- **Uncertainty:** the run is repeated with low and high parameter sets (stock, ramp-up);
  the band is shown alongside the central run. **In the PoC, scenario bands are bounds
  runs, not true P10-P90**, and are labelled as such; Monte Carlo sampling over the inputs'
  ranges would turn them into quantiles (§7).

**Re-exports within the EU** (decision 2026-11-27, option B; default on, `reexports:
adjust`): a member state supplying the focus country passes on part of what it imported.
The share of its flow affected by the shock = its own imports from the shocked origin / its
imports from everyone, over the baseline months, labelled `inferred`. One step only (its
own re-imports from other members are not traced further). A member with no recorded
imports gets the EU-wide share of imports from outside the EU (labelled fallback): assuming
zero would understate, the costlier error. Non-EU suppliers count as their own source.
`direct_only` turns this off for comparison. First real run: Germany's exposure to China
rises from 31% to 44% (Slovakia, the largest supplier, imported 29% from China).

Output:
- per site and week: received, used, shortfall, stock left;
- per site: **Time to Survive** (weeks until its shortfall starts) and **Time to Recover**
  (weeks until supply is back, from C3);
- per step: the gap curve with its band, with and without substitutes.

Acceptance:
- [ ] Simulation is a pure function and unit-tested:
  - zero shock gives zero gap;
  - a full shock with zero stock gives a gap equal to the lost inflow from week 0;
  - N weeks of stock delays a site's gap by exactly N weeks;
  - pro rata gives every buyer of a market the same relative loss;
  - priority serves priority sectors in full before others get anything;
  - gallium content is conserved across steps (inputs = outputs + shortfalls).
- [ ] A run is saved with snapshot, forecast run, engine version and assumptions; reopening
      it recomputes identical results (test).
- [ ] The timeline marks which values are assumptions.

### C2a. Reported site stock from the corporate platform

Approved by Vova 2026-12-08 (ADR 0021). Replaces C2's assumed stock with a
reported figure where a company has one on the corporate platform and has consented to its
use here. Optional: with no readings, every run is exactly what it is today.

**Today:** a site's stock is an assumption, weeks of cover per sector x the site's weekly
demand, and the low and high runs scale every site's stock by 0.7 and 1.3.

**The platform (stand-in, `services/platform`, Kotlin).** Serves inventory readings its
customers reported, in its own terms, as a page with a cursor:

```
GET /v1/inventory-readings?after=<cursor>&limit=<n>        Authorization: Bearer <key>
-> { items: [Reading], next_cursor }
Reading = { reading_id, platform_site_id, site_name, company: { platform_company_id, name },
            material, quantity, unit, as_of (date), reported_at (timestamp),
            origin: "customer_data", consent: { ref, scope, granted_at } | null,
            synthetic: true }
```

The contract is `protocol/platform-api/v1.yaml` with example responses; quantities are
decimal strings. Synthetic data, from a fixed seed: Demo Wafer Works plant A (consented,
one reading a week for the last 10 weeks), plant B (a customer without consent), and one
site we have no mapping for. Everything else in C1a is not a platform customer.

**Ingest (`resmap-ingest platform-inventory`).** Polls from its last cursor and, per
reading, in this order, drops and counts it:
1. without consent whose scope is this deployment (`no_consent`);
2. for a site not in our mapping, `ingest/mappings/platform-sites.csv`, reviewed like code
   (`unmapped_site`);
3. for a material or unit we cannot convert to the field's unit (`unknown_unit`).

Otherwise it appends one observation: subject the mapped site, field `stock`, material,
p10 = p50 = p90 = the quantity, period = `as_of`, `received_at` = when we fetched it, basis
`reported`, `synthetic` as the feed says, trust 0.8 (a company's own report; versioned),
source = the reporting company via the platform (`company:<id>@platform`, kind `company`),
and the consent reference in a new `consent_ref` column. Idempotent by `reading_id` (stored
as the observation's `external_id`, unique per source). The run's counts (stored, and
dropped per reason) go to the log and are kept with the feed's cursor
(`ingest_cursor.last_run`); a metric waits for telemetry in ingest. A reading never
crosses without consent, whatever else is wrong with it: the consent check comes first.

**Using a reading in a run: the age rule** (accepted 2026-12-08). A reading is
the stock at its `as_of` date, but the run needs the stock at its own as-of date T. Rule
`stock/site` v1:
- **Which reading:** the latest by `as_of` among readings received by T (vintages), so an
  old run is reproduced with the readings it had.
- **Central value:** the reading as reported, carried forward unchanged. Rolling it
  forward with our own estimate of inflows and use would add our model's error to the
  company's figure; in the baseline a site receives what it uses, so carrying forward is
  the same steady-state assumption.
- **Range, not confidence, widens with age.** The figure was right when reported; what
  fades is how well it describes T. Deviations from steady state build up like a random
  walk, so the half-width grows with the square root of the age a (weeks):
  `w(a) = 5% + 7% x sqrt(a)`. 5% when fresh (counting and reporting error), 19% at 4
  weeks, about 30% at 13 weeks: as wide as the assumption's own bounds.
- **Cut-off at 13 weeks:** an older reading says no more than the assumption, so the site
  falls back to weeks of cover, and the run says why ("reading of 2026-08-30 too old").
- **Confidence** stays the reporter's trust (0.8). ADR 0009 keeps precision and
  likelihood apart; letting age lower both would count it twice.
- All parameters (5%, 7%, 13 weeks, 0.8) are versioned rule parameters, guesses until
  calibration (§7) compares readings with later readings of the same site.

**In the run.** Each site's stock is a Quantity: reported (with date, age, source and
consent) or assumed (weeks of cover). The low and high runs use each site's own bounds:
`stock x (1 - w)` and `stock x (1 + w)` for a reported site, x 0.7 and x 1.3 for an assumed
one. Saved runs record the readings they used. The site table and timeline show per site
"reported 1,240 kg on 20 Nov (18 days old), consent <ref>" or "assumed: 4 weeks of cover",
and Time to Survive says which it rests on.

Acceptance:
- [x] The platform's responses validate against `v1.yaml`; requests without the bearer key
      get 401; pages are stable for a cursor (Kotlin tests). Ingest parses the contract's
      examples (pytest).
- [x] Ingest stores consented, mapped readings as above and drops the rest with their
      reason; no reading without consent reaches the database (test against Postgres);
      re-running adds nothing.
- [x] Rule tests: latest reading by `as_of` among those received by T; half-width 5% at
      age 0, 19% at 4 weeks; not used after 13 weeks; confidence unchanged by age.
- [x] A run with no readings gives exactly today's results (test).
- [x] A site with a reading starts the run with that stock and its own bounds; a saved run
      reopens with the same readings even after newer ones arrive (test).
- [x] The UI shows per site whether stock is reported or assumed, the reading's date, age
      and consent; reported figures are marked synthetic.

### C3. Substitution: "who can step in, and how fast?"

Input: the scenario from C2.

- **Substitutes are potential edges** that exist only inside a scenario run (§4.8):
  - other origin markets with spare capacity (production and capacity from USGS where
    available; spare capacity `inferred` or synthetic);
  - domestic sites with spare capacity (from confidential totals, C4).
- Each potential source has a **ramp-up curve**: weekly available volume as P10 / P50 / P90.
- **Qualification (minimal):** one delay per sector and material (`sector_qualification`,
  synthetic). A site may use substitute supply only once its sector's delay has passed.
  Supplier ramp-up and buyer qualification run in parallel; recovery comes when both are
  done.
- **Allocation, week by week, through a shared ledger:** each source's available volume is
  shared out among the markets that want it, by an explicit rule, and what is taken is gone.
  Rules: `existing_customers_first` (default: in proportion to pre-shock purchases from that
  source) or `emergency_priority` (priority sectors first, across markets). Inside a market,
  the C2 sharing rule and the qualification check decide which sites get it.
- Allocation sits behind one interface, so an optimising strategy (linear programme) can be
  added later as a second strategy (§7).
- **PoC implementation (2026-11-27):**
  - Sources: spare capacity = capacity - production per producing country (USGS 2026; Japan,
    Russia), and pooled idle capacity (production 0) restarting. The shocked origin is never
    a substitute. Domestic spare capacity from confidential totals is not wired yet.
  - The focus country's share: producing sources by its past purchases from them
    (existing customers first); idle capacity by its share of EU imports from outside the EU
    (it has no customers yet, and trade "from" those countries is re-export).
  - Ramp-up defaults: producing sources from week 4, full by week 12; idle capacity from
    week 26, full by week 52. Qualification defaults: semiconductors 8 weeks, defence 16,
    others 4. All stored with the run and overridable.
  - Results: Time to Recover per site (equal to the horizon = not recovered within it) and
    the gap curve with and without substitutes.
  - Not modelled: competition with other EU countries beyond the share rule, and trade
    restrictions on particular sources (e.g. sanctions).

Acceptance:
- [ ] Allocation is deterministic and tested on a fixture.
- [ ] A source never gives out more than it has in a week, summed over all markets (test).
- [ ] A site never uses substitute supply before its qualification delay has passed (test).
- [ ] Time to Recover is computed per site, and coverage feeds the C2 gap curve ("with
      substitutes").

### C4. Ask the owners: confidential aggregate answers (synthetic owners)

The mechanism for "data its owners guard closely". Protocol in `PROTOCOL.md`, decision in
ADR 0005.

- **Which data comes this way** is set per field (§4.4): stock and spare capacity by default;
  supplier links and delivery volumes are shared observations instead. A request's legal
  basis can override the default.
- An analyst creates a **request** in the web app: question (e.g. "current gallium stock",
  "spare GaAs wafer capacity"), field, unit, scale and max value, target group (a
  `node_group`: a market and a sector, e.g. "Germany · gallium · semiconductor sites"),
  **legal basis** (`voluntary`, `IMERA Art. 27 (emergency)`, ...), k minimum (default 5),
  deadline. The API signs it.
- An owner organisation answers in the **Electron owner client** (C8): the value is split
  into two secret shares on the company's machine and sent encrypted to aggregators A
  and B (separate operators, ADRs 0020 and 0021). Neither aggregator, nor the API, nor the analyst
  ever sees an individual value.
- After the deadline the API combines the two sums if both report the same contributor set
  and `count >= k`; otherwise "suppressed: too few contributors".
- Most demo answers come from a **synthetic owner generator** (flagged synthetic); at least
  one is entered live in the owner client during the demo.
- A combined result **stays with the ministry that asked** (ADR 0022 decision 7): shown on
  the request, readable only by its tenant, as a synthetic Quantity. It is not written to
  the shared observation log, which every tenant reads: owners answered one ministry's
  question under its legal basis. Feeding that ministry's own scenarios (C2 stock, C3 spare
  capacity at group level) comes later.
- Known limitation, shown in the UI and ADR 0005: the dominance rule isn't enforced on
  secret-shared data in the PoC.

Acceptance:
- [x] No API route returns an individual answer (architecture test + endpoint tests).
- [x] Aggregators store no plaintext values (test reads their storage).
- [x] Both aggregators pass the shared protocol test vectors.
- [x] k suppression and the A/B contributor-set check are tested, including mismatches.
- [ ] Unsigned or altered requests are refused by the owner client (test).
- [ ] A correctly signed request naming an aggregator not on the pinned aggregator list is
      refused by the owner client and by both aggregators (test vector, ADR 0020).
      Aggregators done; the owner client follows in Phase 6.
- [x] Only owners certified by B count; B certifies only against a valid, unused one-time
      enrolment code (tests).
- [x] The API cannot reach either aggregator's database, and A and B cannot reach each
      other's, nor the API's (`scripts/check-isolation.sh`, by name and by IP, in CI).
- [ ] Every request, submission receipt and combination is in the audit log.

### C5. Identity, audit and monitoring

- Keycloak (OIDC). Web: authorization code + PKCE, run by the API as a backend for frontend
  (ADR 0016): tokens stay on the server, the browser holds an `httpOnly`, `SameSite=Strict`
  session cookie, and state-changing requests carry a CSRF header. Other clients (owner
  client, MCP agent) send bearer tokens checked against Keycloak's keys. Owner client:
  native-app flow with PKCE via the system browser. Roles `analyst`, `admin`, `owner`;
  `tenant` and `organisation` claims, editable by admins only.
- Every route declares who may call it (public, or a list of roles). Both login paths end in
  one principal: user, tenant, organisation, roles.
- Tenants (ADR 0017): a tenant is one government body. Evidence and the network are shared;
  scenario runs (later C4 requests) belong to a tenant. Every analyst in a tenant can open
  its runs; other tenants get 404. Enforced in the API and by Postgres row-level security.
- Audit log (ADR 0018): append-only, **hash-chained** per tenant (each row stores the
  previous row's hash), written only through a database function. Records user, tenant,
  action, parameters, time; for C4 the request id and contributor count, never identities
  of contributors to an aggregate. The API writes each chain's latest hash to Loki every few
  minutes (anchors). A verifier command checks the hashes and the anchors.
- Monitoring: OpenTelemetry traces and metrics from every service (incl. the Kotlin
  platform stand-in), Prometheus, Loki, Grafana; dashboards and alert rules in git (aggregator
  unreachable, A/B count mismatch, ingest staleness, error rate).

Acceptance:
- [x] Unauthenticated requests to any non-public route are rejected with 401; a route
      without an access declaration stops the app (tests).
- [x] A session request that changes state without the CSRF header is rejected (test).
- [x] Tenant B cannot read tenant A's run, through the API or in SQL with tenant B set; with
      no tenant set, SQL returns no runs (tests).
- [x] Each scenario run and C4 action writes an audit row; the verifier detects a modified
      row, a deleted newest row and a rewritten chain (against an anchor) (tests).
- [x] A Grafana dashboard shows request rate, errors and aggregation status; one alert rule
      fires in a test (e.g. aggregator B stopped). Request rate, errors, latency, anchors,
      data age, aggregator heartbeats, polls, submissions, results, enrolments and
      combinations are on the dashboard; every rule fires in a promtool test; ApiDown and
      AggregatorDown (B stopped) fired live.

### C6. Alerts (LLM extraction)

*Accepted by Vova 2026-12-08 (ADR 0024 decision 6). Built 2026-12-08: the scenario prefill
is offered for gallium export restrictions only, the events the engine can model.*

Public news items about gallium are read by an LLM. It extracts the supply events they
report, and code checks every extraction against the text before anything is stored. Each
event becomes an **alert**. Only a figure the text itself states becomes an
**observation**; an event with no stated figure stays an alert and never turns into a
number in the model.

- **Items.** One record per news item: title, text, URL, publication date, source, licence,
  `synthetic`. **Live source:** European Commission press releases (CC BY 4.0, Decision
  2011/833/EU; DATA-SOURCES.md). The Press Corner offers no documented feed (checked
  2026-12-08), and we do not scrape it, so an operator adds items as files
  (`resmap-ingest news <dir>`). A documented feed can replace that step later.
- **Extraction.** Claude Sonnet 5.5 at effort `low`, with structured outputs (a fixed
  schema). The output is `relevant` (is the item about the supply of gallium or a
  watch-list product?) and `events[]`. Each event has:
  - `type`: one of `export_restriction`, `export_restriction_lifted`,
    `production_outage`, `capacity_change`, `other`;
  - `country`: ISO 3166 alpha-2, the country whose supply is affected;
  - `product`: one of `gallium`, `gaas_wafer`, `rf_amplifier`;
  - `effective_from`: a date, or null when the text gives none;
  - `stated_share`: the share of supply still allowed, 0 to 1, only when the text states it
    (a full ban is 0); null otherwise;
  - `stated_capacity_t`: a capacity change in tonnes a year, only when stated;
  - `quote`: the sentence that reports the event, copied verbatim.

  The model reports no confidence; code sets it (below).
- **Checks, by code, before storing.** A failing event is dropped and the reason logged:
  - the quote appears verbatim in the item (whitespace normalised);
  - every number in `stated_share` and `stated_capacity_t` appears in the quote, as written
    or as a percentage;
  - the country is a valid code; a stated date is in the text.
- **Alert.** Each surviving event is stored in `alert`: the event, item, model, prompt
  version and extraction time. Confidence is the source's trust (Commission press release
  0.7, synthetic item 0.5) times 0.7 when the item gives no date and its publication date
  stands in.
- **Observations, stated figures only, basis `inferred`.** They go through
  `append_observation()` with the item as source:
  - an export restriction with a stated share (or a ban) becomes field
    `export_allowed_share` on the origin market, for the period from `effective_from` or
    the publication date;
  - a stated capacity change becomes `capacity` on the origin market.
- **Screen.** An Alerts list shows the event, country, product, date, quote, a link to the
  item, the confidence and a *synthetic* badge. **Open as scenario** opens C2 prefilled:
  the origin, and the remaining share (the stated share, or 0 for a ban; editable).

**Evaluation set, run as a test:** 20 hand-labelled items.
- 14 synthetic, flagged, modelled on real kinds of event:
  - a licence regime, a full ban, a lifting, a plant outage, a capacity announcement;
  - two events in one item;
  - a negation ("has not restricted");
  - an unrelated item that mentions gallium;
  - no date given.
- 6 real Commission press releases.

Labels give `relevant` and the expected events (type, country, product, date, stated
figures).
- Per PR, free: recorded model outputs replayed through the checks and the mapping to
  alerts and observations.
- Live, on main or nightly: about $0.10 a run.

Acceptance:
- [x] Relevance is right on at least 19 of 20 items.
- [x] Events (type, country, product) reach an F1 of at least 0.9 against the labels.
- [x] Stated figures and dates are exactly right wherever they are labelled.
- [x] Not one stored event fails the quote check: an event whose quote is not in the text
      is dropped, never stored (test with an injected fabricated quote).
- [x] An event with no stated figure creates an alert and no observation (test).
- [x] Every alert and observation from a synthetic item is `synthetic` (test).
- [x] Open as scenario passes the origin and the remaining share to C2 (e2e test).

### C7. Analyst agent (LLM, via MCP)

An MCP server (`apps/mcp`) exposes read-only API capabilities as tools: exposure for a
product, run a scenario, list substitutes, get a request's aggregate; each takes an
optional as-of date. An analyst agent answers questions such as "If China stops gallium
exports, which EU sectors are hit first and who can cover the gap?" by calling the tools,
and **cites the provenance** of every number it uses, including its range and confidence. Tool calls go through the API under the user's identity, so they are
authorised and audited (ADR 0024).

- **Tools** (MCP, read-only): `import_exposure` (a market's imports by origin with
  concentration), `run_shock_scenario` (runs and stores a scenario run for the analyst's
  tenant, the only state the agent can create, audited like any run), `scenario_result`
  (a stored run's sites, gaps and substitutes, summarised), `request_aggregate` (a request's
  released total or why there is none). Every value is a Quantity with its provenance.
- **Answers** come as text plus claims: each claim names the tool call and the field its
  number came from. Code checks that every number in the text is a claim and every claim
  matches its tool result; a failing answer is sent back once, then refused.

Acceptance:
- [ ] Every numeric claim in an agent answer maps to a tool result (checked by the eval).
- [ ] The agent can't reach owner answers or endpoints that change data or requests (no
      such tools exist); its only effect is a stored, audited scenario run.
- [ ] Eval set of 10+ questions with expected tool calls and facts runs in CI.

### C8. Owner client (Electron)

The desktop app a company installs to answer requests (ADR 0022).

- **Login** as the organisation: system browser, loopback redirect, PKCE (a public client).
  The organisation id from the login is the owner id in invitations.
- **Keys and enrolment:** an Ed25519 key generated on first run in the main process, stored
  encrypted with the OS keychain (`safeStorage`). The person enters the one-time code from
  aggregator B's operator once; the client enrols with B and keeps the certificate. The key
  never passes through the API.
- **Trust it pins:** the aggregator list and the government keys of the tenants it answers,
  from its configuration, never from the API.
- **Inbox** from `GET /api/owner/requests` (requests whose invitation includes this
  organisation; never the invitation itself). Before showing one, the client runs
  PROTOCOL.md 5.1; a request that fails is shown as refused, with the reason, and cannot be
  answered. Each shows the issuer, the legal basis, the question, the unit and maximum, the
  deadline and exactly what will be published ("only the total across at least k
  organisations").
- **Answer:** on submit the main process scales the value, splits it, encrypts a share to
  each of A and B, signs both and sends each straight to its aggregator. It shows both
  receipts (request id, party, time received) and keeps them. A new answer before the
  deadline replaces the old one, at both aggregators.
- **Security:** keys, crypto and network in the main process only; the window gets a
  preload API of named functions (status, sign in, enrol; then list requests, answer,
  receipts); contextIsolation and the sandbox on, nodeIntegration and remote content off, a
  CSP without network access (`connect-src 'none'`), navigation, new windows and
  permissions refused.
- Packaged builds for macOS (and Linux in CI).

The **synthetic owner generator** (`pnpm owners:synthetic`) enrols synthetic owners with
codes from B and answers open requests with made-up values through the same protocol code,
so a demo reaches k answers.

Acceptance:
- [x] The API's owner inbox returns only requests inviting the caller's organisation, and
      never an invitation (tests).
- [x] The client refuses a request that fails PROTOCOL.md 5.1 (unsigned, altered, or naming
      an aggregator not on its list), on the protocol test vectors (test).
- [x] Enrolment with a valid code gives a certificate the aggregators accept; the private
      key is stored only encrypted (tests).
- [x] No plaintext value leaves the main process: every outgoing request captured in a
      test contains no value or share in the clear.
- [x] Both receipts verify with the aggregators' listed keys and are kept.
- [x] Playwright drives the packaged app (`pnpm e2e`, stubbed services): the security
      settings from inside the window; the whole flow (sign in, enrol, answer, receipts)
      is driven against the running stack by `e2e:live`.
- [x] Full stack (`pnpm e2e:stack`): analyst request -> client answer + synthetic owners ->
      deadline -> both results -> combined total on the request, or suppressed below k.

### C9. Evidence and derived values

The pipeline from observations to the values every other capability uses (§4.5-4.6).

- **Observations** are appended only through `append_observation()`, which also writes the
  outbox event (ADR 0008). No update or delete.
- **Rules** are code, one per field and level (country / site), versioned, with parameters
  and test cases. Field types (flow / stock) decide how periods are split or sampled.
- **Recompute:** a new observation triggers recompute of the values that depend on it,
  through the outbox and the worker; a rule change triggers a batch recompute into a new
  snapshot, keeping the old one.
- **As of:** any view can be shown as known on a past date (observations received up to
  then, through the rule versions of the time).
- **Consistency checks** flag, never fix: a site shipping more than its capacity; known
  draws exceeding a market's supply; supply after a closure date. A flag lowers the
  confidence of the values involved.
- **Calibration report:** for values whose outcome is later observed, coverage of the
  P10-P90 range and accuracy by confidence band.

Acceptance:
- [ ] Direct inserts, updates and deletes on `observation` are refused (test against the
      database grants).
- [ ] An observation and its outbox event are written together or not at all (test).
- [ ] Each rule has test cases, including two agreeing sources, an old outlier and a
      conflict.
- [ ] An as-of query for a past date ignores observations received after it (test).
- [ ] A rule change produces a new snapshot; values in the old snapshot are unchanged
      (test).
- [ ] Every derived value lists the observations and rule version it came from.

### C10. Forecasting

The no-shock baseline that C2 runs against, and the source of the widening band.

- A forecast is stored as its own data (§4.7): series, **origin** (the vintage date it was
  made from), target month, P10 / P50 / P90, model and version. Never overwritten.
- Models run in Python (ingest service, ADR 0006) behind one interface. **Baseline v1:**
  mean of the last *n* measured months; range from their spread, widened with distance;
  confidence discounted per month ahead. All parameters versioned.
- **Benchmark:** seasonal naive. A model is promoted only if it beats both the current model
  and the benchmark in the backtest.
- **Backtest:** rolling origin over the history, each forecast made only from the vintages
  known at its origin. Scores: MASE, pinball loss, coverage of P10-P90.
- **Vintage availability:** Eurostat's bulk files hold only the latest vintage (the whole
  archive is regenerated monthly), so past revisions can't be recovered from them. History
  loaded once is a single vintage; true vintages accumulate from the first monthly run.
  Until then, backtests use the single vintage and say so (no revision effects measured).
- **Known data issues, handled explicitly:** short and lumpy series (intermittent demand);
  a structural break when China introduced export licensing for gallium (August 2023), set
  as a model parameter, not left to the window.

Acceptance:
- [ ] The backtest never uses an observation received after the forecast origin (leakage
      test).
- [ ] Forecast runs are append-only; a new run never changes an old one (test).
- [ ] The backtest runs in CI on a fixture series; a model that loses to the benchmark is
      not promoted (test).
- [ ] Baseline v1 reproduces its worked example (two months of 17 and 14 give 13 / 15.5 /
      18 one month ahead).

### Front-end quality (applies to web and owner client)

Semantic HTML, hand-written CSS (CSS modules, custom properties for theme), keyboard
navigable, WCAG 2.1 AA (axe in Playwright on every screen), responsive down to a laptop
split screen. Public-sector software falls under the EU Web Accessibility Directive.

## 4. Data model

Draft 2026-11-27, from the design dialog (study notes in
`docs/notes/2026-11-26-values-rules-time.md`). Decisions behind it: ADR 0004 (storage),
ADR 0008 (events), ADR 0009 (values, confidence, ranges), ADR 0015 (gallium trade data) and ADRs
0010-0014 (to be written). Everything is in PostgreSQL.

### 4.1 Principles

1. **Observations, not facts.** The database never stores a value as true. It stores
   immutable observations, each with a source, and derives every value from them with a
   versioned rule. A newer number is one more observation; nothing is overwritten.
2. **Every number is a `Quantity`**: a P10 / P50 / P90 range (all three equal for a plain
   figure), a unit, a confidence score from 0 to 1, a basis (`reported`, `derived`,
   `inferred`), a `synthetic` flag, a source, a period and a received date.
   - **Confidence** says how likely the value is right. **The range** says how precise it
     is. Both are checked by calibration against outcomes: 80% of actual values should fall
     inside P10-P90, and values rated 0.8 should be right about 80% of the time.
   - **`synthetic`** is separate from confidence: a synthetic value is always marked, whatever
     its score.
3. **Two dates on every observation.**
   - **Period:** the time the value describes. Taken from the source; when the source gives
     none, the received date's month stands in, with lower confidence.
   - **Received:** when it reached us. Always known. Together the received dates form
     **vintages**: the data as it was known on any past date can be rebuilt by filtering
     `received_at <= as_of`.
4. **Each observation keeps its source's grain** (a year stays a year). Derived values are
   **monthly rates**; the scenario runs in **weeks**.

### 4.2 Reference data

```
source(id, name, kind, url, licence, attribution)
    -- kind: statistics | company | news | analyst | generator (synthetic)
country(iso3, name, eu_member)
material(id, name, kind, unit)
    -- kind: commodity (gallium) | engineered (GaAs wafer, RF amplifier)
material_code(material_id, code_system, code, share: Quantity, source_id)
    -- maps trade codes to materials; a code may cover other materials too, so `share`
    -- says how much of the code is this material
material_link(from_material, to_material, kind, coefficient: Quantity, source_id)
    -- kind: input_to (gallium -> GaAs wafer, kg Ga per unit) | substitute_for
sector(id, name, priority)         -- priority: served first under the priority rule
sector_qualification(sector_id, material_id, delay_weeks: Quantity, source_id)
    -- minimal qualification: one delay per sector and material (synthetic in the PoC)
```

### 4.3 Supply network

One graph with one layer per material. Layers are joined by `material_link` (input_to).

```
company(id, name, country_iso3, identifiers_json, synthetic)
    -- identifiers: VAT, LEI; empty for synthetic companies
node(id, kind, country_iso3, material_id, company_id, sector_id, name, synthetic)
    -- kind = market: one per (material, country), origin countries included.
    --        material_id set; company_id, sector_id null.
    -- kind = site:   one plant. company_id and sector_id set; material_id null
    --        (a site's materials are in site_material).
site_material(site_id, material_id, role)          -- role: consumes | produces
edge(id, from_node, to_node, material_id, kind, synthetic)
    -- kind: trade  (market -> market, from trade statistics)
    --       draw   (market -> site)
    --       output (site -> market)
    --       direct (site -> site, known supply that bypasses the market)
    -- an edge row is identity only; its values are observations and derived values
node_group(id, market_id, sector_id)
    -- target of confidential totals: e.g. "Germany . gallium . semiconductor sites"
```

**Not stored as graph elements:**
- **Unattributed** is a computed residual of the market balance (4.6), never a node.
- **Substitutes** are potential edges that exist only inside a scenario run (4.8).

### 4.4 Fields

Each field is defined once, in code, with its subject, unit, and whether it is a **flow**
(covers a period; can be split or summed) or a **stock** (a snapshot at a date; cannot be
split).

| Field | Subject | Type | Typical source | Path for owner data (ADR 0011) |
|---|---|---|---|---|
| `volume` | edge | flow | trade statistics, ERP | shared, restricted access |
| `exists` | edge | - | news, ERP | shared |
| `production` | market | flow | USGS | - |
| `capacity` | site | flow | announcements, owners | shared |
| `consumption` | site | flow | owners | shared |
| `stock` | site, node_group, market | stock | owners; the corporate platform (C2a) | confidential total (node_group); named per site only with the owner's consent for this deployment (ADR 0021) |
| `spare_capacity` | site, node_group | flow | owners | confidential total (node_group) |

A request's legal basis can override the path (e.g. an emergency request under IMERA that
requires named figures).

### 4.5 Observations and rules

```
observation(id, subject_kind, subject_id, field, material_id,
            p10, p50, p90, unit,
            period_start, period_end, period_from_source,
            received_at, source_id, trust, basis, synthetic,
            request_id)
    -- subject_kind: edge | node | node_group
    -- period_from_source = false when the period was taken from received_at
    -- trust: the source's starting trust for this kind of observation (0..1)
    -- request_id: set when the observation is a confidential total from C4
    -- append-only: no UPDATE or DELETE (enforced by grants; architecture test)
    -- written only through append_observation(), which also writes the outbox event
    -- in the same transaction (ADR 0008)
outbox(id, topic, key, payload_json, created_at, processed_at)
rule_version(id, field, level, version, params_json, created_at)
    -- level: country | site. The rule's logic is code with test cases; this row
    -- records which version and parameters produced a derived value
```

### 4.6 Derived values

```
snapshot(id, as_of, rule_set_json, created_at)
    -- the data version: observations received up to as_of, run through these rule versions
derived_value(snapshot_id, subject_kind, subject_id, field, material_id, month,
              p10, p50, p90, unit, confidence, basis, status, synthetic,
              rule_version_id, based_on_ids, computed_at)
    -- one row per subject, field and month, as a monthly rate
    -- status (edges): observed | inferred
market_balance(snapshot_id, market_id, month,
               imports, output, draws_known, stock_change, unattributed,
               flag)                                     -- a view; all are Quantities
    -- imports + output = draws_known + unattributed + stock_change
    -- (exports are out of scope for the PoC)
    -- flag: draws_known > imports + output (double counting, stale figure, bad match)
```

### 4.7 Forecasts

```
forecast_run(id, model, model_version, origin, snapshot_id, created_at)
    -- origin: the vintage date the forecast was made from; never overwritten
forecast_value(run_id, subject_kind, subject_id, field, target_month, p10, p50, p90)
backtest_result(model, model_version, field, origin, horizon_months,
                mase, pinball_loss, coverage_80, benchmark, beats_benchmark)
    -- rolling-origin evaluation on vintages (no look-ahead); benchmark: seasonal naive
```

### 4.8 Scenarios

```
scenario(id, tenant, user_id, name, created_at)
scenario_run(id, scenario_id, snapshot_id, forecast_run_id, engine_version,
             assumptions_json, created_at)
    -- assumptions: shock (edges set to zero, from week, duration), sharing rule
    -- (pro_rata | priority), substitutes on/off, allocation rule (existing customers
    -- first | emergency priority), stock assumptions, qualification delays used
scenario_substitute(run_id, source_market_id, material_id, ramp_json)
    -- potential supply: weekly P10/P50/P90 volumes available from this source,
    -- shared out among markets by the allocation rule
scenario_result(run_id, node_id, week, received, used, short, stock)   -- Quantities
scenario_site_summary(run_id, site_id, time_to_survive, time_to_recover)
    -- weeks; null time_to_recover = not recovered within the horizon
```

A run is reproducible: snapshot, forecast run, engine version and assumptions are enough to
compute it again.

### 4.9 Owner requests, identity and audit

```
organisation(id, name, synthetic, signing_pub_key)
owner_request(id, tenant, question, field, unit, node_group_id, legal_basis,
              k_min, deadline, signature)
-- owner answers are NOT in this database: aggregators A and B hold encrypted shares
aggregate_result(id, request_id, total, count, suppressed, combined_at)
    -- when not suppressed, also written as an observation on the node_group,
    -- with request_id set
audit_log(id, tenant, user_id, action, params_json, at, prev_hash, hash)
```

### 4.10 Known simplifications (PoC)

- Every step routes through markets. In the product, engineered materials would mostly use
  `direct` edges; markets would then hold only the trade constraint and the residual.
- No exports; trade within the EU is not modelled as a whole.
- Company and site are one-to-one in the synthetic data.
- Qualification is one delay per sector and material; no cascade along steps.

## 5. Screens

The design treats time like a weather forecast: one timeline drives every view, the past is
drawn solid, the future as a band that widens with distance, and scenarios can be compared
like weather models. The main view is not a map: a supply shock travels along supply links
and material steps, not through space. Mockups: the "Resilience Map" design canvas
(scenario screen and market panel).

1. **Overview** (entry): the material; a country view at **country level only** (real data):
   one badge or colour per country market, with import dependency by origin, concentration,
   share placed at known sites, and, in a scenario, the shortfall. Click a country to open
   its market panel.
2. **Scenario** (main screen): shock, assumptions (always visible at the top), sharing rule,
   substitutes on/off; and three linked views, one per question in the ad:
   1. **Who depends:** flow by step, origins -> markets -> sites -> next step, in gallium
      content. **PoC (2026-11-27): lists of bars per step instead of a Sankey diagram**, so
      every value stays readable text (supplied / short of demand, stock left), with no
      colour-only encoding; the origins list strikes through only flows that stop entirely
      and labels re-exports with the share they lose. A Sankey remains a later option.
   2. **When it hits, who recovers:** Time to Survive / Time to Recover bars per site or
      sector, grouped by step, with the qualification point marked.
   3. **How big:** the gap curve per step, observed past and scenario band, with and
      without substitutes; a second scenario can be overlaid.
   - **Timeline** (shared by all three): from the observed past to the scenario horizon;
     drag, step or play. An **"as known then / as known now"** toggle shows the data as of
     a past vintage.
3. **Market panel** (drill-down from a market): inflows by origin and site, draws by site,
   unattributed, stock, the market balance, the sharing rule, and "ask the owners" (C4).
4. **Supply network** (drill-down from a market or site): a node-and-link graph.
   - **Selection:** a start node (market or site), a depth of 1-3 edges in both directions,
     and a month.
   - **Only what was active in the month:** edges with a known value that month, and the
     nodes reachable from the start through them within the depth. (Edges are identity;
     without this, a link seen once years ago pulls its countries in.)
   - **Layout by material stage and role, not by distance:** per material in `input_to`
     order, three columns: other countries' markets | the focus country's market | sites
     using it. Revised 2026-11-27 from "longest path": on real data, trade among EU markets
     of one material stretched longest-path layouts to 11 columns.
   - **Drawing:** markets and sites look different; synthetic nodes are hatched and
     labelled; edge width grows with volume (square root); edges without a value that
     month are dashed.
   - **Market balance** for each market inside the depth limit (a market on the boundary
     has flows cut off, which would show as false unattributed volume): inflow, known draws,
     and the residual, labelled "unattributed" when positive and "drawn from stock or
     unknown supply" when negative.
   - **Evidence panel** for the selected node or edge: value as a Quantity, the
     observations behind it (vintages, newest first), and for a node its flows in and out
     as buttons (the keyboard path through the graph).
   - Acceptance: every node is a focusable button; axe clean; selection, layout and balance
     are unit-tested; the neighbourhood query is tested on a fixture with a cycle.
5. **Requests:** create an owner request (field, node group, legal basis, k), see the
   aggregate or the suppression. Owners answer in the Electron owner client (C8).
6. **Ask:** the analyst agent chat (C7), answers with citations.
7. **Audit:** the log (admin).

Every screen:
- every number shows its range and confidence; its evidence panel shows observations, rule
  version, basis and source;
- low confidence is drawn faded or hatched, so a shortfall based on guesses looks different
  from one backed by company data;
- synthetic values are visibly marked;
- state is never shown by colour alone (pattern, icon and text too), so views work for
  colour-blind users and in a black-and-white printed briefing;
- a footer with source attributions.

**Briefing export:** a one-page summary of a scenario run: assumptions, exposed sectors,
timing, substitutes, with the range and source of every number, and the run's snapshot id.

## 6. Non-functional

- Runs locally with `docker compose up` and one seed command.
- Tests: domain unit tests, API tests, rule test cases, architecture checks, the forecast
  backtest, LLM eval sets; all in CI (GitHub Actions) and in a local `pnpm check`.
- Events through the Postgres outbox and the worker (ADR 0008); consumers idempotent.
- Performance (PoC scale): a scenario run, including the low/high runs, completes in under
  2 seconds; changing the sharing rule or substitutes recomputes without a page reload.
- Deployment: Helm chart on Kubernetes; Terraform for a local kind cluster and optionally
  Exoscale SKS in Vienna; CI/CD with GitHub Actions (images to GHCR, plan on PR, deploy on
  tag).

## 7. Out of scope for the PoC

**Data and hosting**
- Real company data; classified hosting.
- **Licence clearance for a product:** Eurostat excludes commercial reuse of some non-EU
  country data (it names China) and of Austrian-declared trade at CN8. Fine for this
  non-commercial work sample; a product would need it cleared.
- **Past vintages of Comext:** not available from the bulk files (ADR 0015).
- **Trade data for gallium scrap, non-EU flows and downstream steps:** no
  gallium-specific codes exist.
- Entity resolution against real registers (VAT, LEI); onboarding and data agreements
  with real owners.

**Confidential aggregation**
- Secure comparison (dominance rule) on shared data; TEE attestation.

**Model** (each a stated extension, not an oversight)
- **Exports**: re-exports compete with domestic users in a shortage; not modelled.
- **Trade within the EU** is not modelled as a whole; each country market stands alone.
- **Site-to-site edges for engineered products**: every step routes through markets. In the
  product, wafers and amplifiers would mostly use direct edges, with markets holding only
  the trade constraint and the residual.
- **Companies with several sites**: company and site are one-to-one in the synthetic data.
- **Releasing national reserves** and **substituting an equivalent material**: the schema
  holds market stock and `substitute_for` links, but C3 does not use them.
- **Optimising allocation** (a linear programme across markets): allocation is rule-based
  (C3); an optimising strategy would answer "what would the best coordinated EU response
  achieve?", and the difference is itself a policy finding.
- **Qualification cascades** along steps, and per-pair qualification (buyer x source):
  one delay per sector and material only.
- **Monte Carlo sampling**: scenario bands are bounds runs, not quantiles.
- **Incremental recompute at scale** (dependency index): full recompute per affected set.

**Other**
- Multi-language news at scale.
