# ADR 0012: Substitution as potential edges, shared out by a stated rule

Date: 2026-12-08 · Status: accepted (Vova, 2026-11-27; recorded 2026-12-08)

## Context
"Who can make up the shortfall, and how fast?" needs supply that does not exist yet:
spare capacity elsewhere, ramping up, which every importing country will also want, and
buyers who must qualify a new supplier before they can use it.

## Decision
- **Substitutes are potential edges** that exist only inside a scenario run, never in the
  stored network (SPEC C3, 4.3).
- **Sources:** spare capacity = capacity - production per producing country (USGS 2026),
  plus pooled idle capacity (production 0) restarting. The shocked origin is never a
  substitute. Domestic spare capacity from owners' totals is not wired in the PoC.
- **Share for the focus country, "existing customers first":** its past purchases from the
  source over all EU purchases from it; for idle capacity with no customers, its share of
  EU imports from outside the EU. Shares across all EU markets add up to the whole source,
  so a source never gives out more than it has (tested).
- **Timing:** a ramp per source (producing: from week 4, full by week 12; idle: from week
  26, full by week 52) and a qualification delay per sector (semiconductors 8 weeks,
  defence 16, others 4). Both run in parallel; recovery comes when both are done. All
  defaults are stored with the run and can be overridden.
- **Results:** Time to Recover per site, and the gap curve with and without substitutes.
- Allocation is deterministic and sits behind one interface, so an optimising strategy
  (a linear programme) can be added as a second rule.

## Consequences
- The answer is explainable line by line ("Japan and Russia from week 4; the gap falls
  from 212 to 81 kg a week; not closed within the horizon").
- Competition with other EU countries is captured only by the share rule; sanctions and
  other restrictions on particular sources are not modelled.

## Alternatives
- A global optimiser over all countries: closer to a market outcome, but opaque and needs
  demand data for every country that the PoC does not have.
- No ramp or qualification: simpler, but it would show substitutes closing gaps on day one.
