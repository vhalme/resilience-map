# ADR 0009: Values from observations, with confidence scores and quantile ranges

Date: 2026-11-27 · Status: accepted · Supersedes: ADR 0003 (in part)

## Context
ADR 0003 put provenance on every number, with one confidence label: `reported` |
`derived` | `inferred` | `synthetic`. The design dialog (study notes 2026-11-26) showed
that one label mixes three different things: how a value was produced, how much we trust
it, and whether it is made up. It also says nothing about precision: "31 t" and "30-34 t"
are different claims.

## Decision
1. **Observations, not facts.** The database stores immutable observations with a source,
   period and received date. Every value is derived from them by a versioned rule (code,
   with test cases), keyed by field and level (country / site).
2. **Every number is a `Quantity`** with:
   - **range:** P10 / P50 / P90, all three equal for a plain figure;
   - **confidence:** a score from 0 to 1, how likely the value is right;
   - **basis:** `reported` | `derived` | `inferred`, how it was produced (ADR 0003's labels,
     minus `synthetic`);
   - **`synthetic`:** a separate flag, always shown, whatever the confidence;
   - source, period, received date.
3. **Both range and confidence are checked by calibration**: 80% of outcomes should fall
   inside P10-P90; values rated 0.8 should be right about 80% of the time.
4. A derived value's confidence is capped by its weakest input; its basis is the weakest
   of its inputs' bases.

## Consequences
- ADR 0003's principle stands (no bare numbers; architecture test on API schemas); its
  single label is split into basis, confidence and `synthetic`.
- Uncertainty propagates through calculations: free capacity = capacity - committed output
  in range arithmetic, so its pessimistic end is visible.
- Quantiles don't add exactly. Derived sums use the conservative assumption (errors move
  together, so ranges add), documented; scenarios use low/high runs until Monte Carlo
  sampling is added.
- Starting trust per source and rule parameters are guesses until calibration data exists;
  they are versioned so they can be tuned.
