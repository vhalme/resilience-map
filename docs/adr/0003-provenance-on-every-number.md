# ADR 0003: Provenance and confidence on every number

Date: 2026-11-08 · Status: superseded in part by ADR 0009 (2026-11-27): the principle
stands; the single confidence label is split into a basis, a 0-1 confidence score and a
separate `synthetic` flag, and every number gains a P10 / P50 / P90 range.

## Context
Decision makers in government act on these figures. The data mixes published statistics,
derived figures, inferred links and, in this PoC, synthetic values. A number without its
origin can't be trusted or challenged.

## Decision
Every quantity carries `sourceId`, `period`, `retrievedAt` and `confidence` (`reported` |
`derived` | `inferred` | `synthetic`), in the database, the API (`Quantity` type) and the UI
(tooltip and evidence panel). Synthetic values are visibly styled. An architecture test
rejects bare numeric quantities in API schemas.

## Consequences
More verbose schemas and payloads; in exchange every chart is explainable and the synthetic
parts can never pass as real.
