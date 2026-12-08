# ADR 0025: Rules versioned in code, values derived on read; no snapshots in the PoC

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08)

## Context
SPEC C9 planned a full evidence pipeline: rules per field with test cases for agreeing,
outlying and conflicting sources; derived values stored per data **snapshot** (an as-of
date and a rule set), recomputed through the outbox when observations or rules change, so
that a rule change produces a new snapshot and leaves the old one untouched; consistency
flags; and a calibration report. The audit of the acceptance criteria (2026-12-08) found
that this layer was never built: there is no snapshot, derived-value or rule-version table.

What is built: observations are append-only (grants, `append_observation()`, the outbox in
the same transaction); every observation keeps its received date, so any query can be run
as of a past date; derived values are computed on read by versioned code, and every
derived Quantity names its rule as its source (`rule:concentration@1`,
`rule:eu-extra-imports@1`, `stock/site@1`, `scenario-engine@2`); a scenario run is stored
with its as-of date, engine version, assumptions and result.

## Decision
- **Rules are code, versioned by id,** and each derived value carries its rule id. No
  rule-version table.
- **No snapshots and no stored derived values.** A value is derived when it is read, from
  the observations known at the as-of date. Reproducibility comes from what a run stores:
  its as-of date, engine version, assumptions and result.
- **No multi-source conflict resolution.** In the PoC every field has one source (Comext
  for trade, USGS for production and capacity, the platform for reported stock, owners'
  totals for requests), so there is nothing to reconcile.
- **Out of scope** (SPEC §7): snapshot tables, batch recompute on a rule change,
  consistency flags, the calibration report, and lists of input observations on derived
  values.

## Consequences
- A past date viewed today runs through today's rules: if a rule changed since, the old
  view is not reproduced exactly. A stored scenario run is, because its result is stored.
- Provenance on screen stays complete for the PoC: source (or rule id), period, received
  date, range, confidence, basis, synthetic. What is missing is the list of observations
  behind a derived value; the evidence panel shows the observations of a subject instead.
- A product with several sources per field would need the full C9: conflict rules with
  test cases, snapshots, and stored derived values recomputed through the outbox.

## Alternatives
- Build C9 as specified: the right design once sources overlap, but days of work for a PoC
  whose fields each have one source.
