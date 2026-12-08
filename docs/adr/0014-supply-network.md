# ADR 0014: The supply network as markets and sites, with an explicit remainder

Date: 2026-12-08 · Status: accepted (Vova, 2026-11-27; recorded 2026-12-08)

## Context
Public trade data knows flows between countries, not between companies. Company-level
links are rarely public, and inventing them would break the rule "no invented facts about
real companies". The model has to join country-level statistics to a (synthetic) site
layer without pretending to know more than it does.

## Decision
- **Two kinds of node:** a **market**, one per material and country (origin countries
  included), and a **site**, one plant of a company (synthetic in the PoC, named "Demo").
- **Edges by kind:** trade (market to market, from Comext), draw (market to site), output
  (site to market of the next material), direct (site to site, a known link that bypasses
  the market). An edge is identity only; its values are observations.
- **Layers per material,** joined by `input_to` links: gallium, GaAs wafers, RF amplifiers.
- **Unattributed is a remainder, never a node:** a market's inflow minus the draws of known
  sites, shown with a flag when known draws exceed supply.
- **Stored in PostgreSQL** (ADR 0004); a recursive query selects the neighbourhood, and the
  domain package simulates it in memory.

## Consequences
- Real data stays at country level; the site layer is visibly synthetic and reconciled to
  real imports (known draws are 60% of each market's imports).
- Re-exports within the EU are traced one step back to their origin (Slovakia's gallium,
  largely Chinese); trade within the EU is not modelled as a whole.

## Alternatives
- Company-to-company edges from bill-of-lading data: richer, but paid or restricted data,
  and naming real firms without a public source is ruled out.
