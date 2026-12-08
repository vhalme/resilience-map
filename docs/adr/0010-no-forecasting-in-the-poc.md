# ADR 0010: No forecasting model in the PoC; a stated, naive baseline

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08)

## Context
SPEC C10 planned forecasting: a baseline model, a seasonal-naive benchmark, rolling-origin
backtests on vintages (MASE, pinball loss, coverage), and forecast runs stored as data.
The PoC's three questions are about a shock: who depends on gallium, when the shortfall
hits, who can cover it. A scenario needs "normal supply" to cut from, not a forecast of
the future, and the data would not support a credible model anyway: the monthly series
are short and lumpy (intermittent), there is a structural break (China's licensing, August
2023), and Comext bulk files hold one vintage only (ADR 0015), so a backtest could not
measure revision effects.

## Decision
- **No forecasting model.** C10 leaves the PoC (SPEC §7).
- **The scenario baseline is stated, not modelled:** the mean of the last 12 covered
  Comext months, per trade edge, converted to weekly; a month with no value counts as
  zero (`packages/domain/src/scenario.ts`). It is a naive "the last year repeats"
  assumption, shown with every run (`baselineMonths`) and stored with it.
- What the design keeps for later forecasting is in place: every observation keeps its
  received date, as-of queries rebuild what was known on a date, and runs store their
  snapshot and assumptions.

## Consequences
- Scenario ranges come from stock bounds (low and high runs), not from uncertainty about
  normal supply; the scenario screen and the agent say so.
- The baseline ignores seasonality, trend and the 2023 break. For gallium imports this is
  the dominant simplification; it is named here so it can be defended, not discovered.
- **A worked example (Germany, October 2025 to September 2026):** one shipment of 6,110 kg
  from China in March 2026 (85% of that month's imports) lifts China's average to about
  645 kg a month, where a typical month is 100 to 200 kg; Slovakia counts at 208 kg a week
  though it supplied nothing in the last three months; Russia's 575 kg in September is one
  of four sizeable months, so a Russia stop costs about 42 kg a week and stocks absorb it.
  The scenario's China gap is therefore driven by one lumpy month. A median or a trimmed
  mean would be more robust; the choice is left open and stated rather than hidden. The
  agent is told the baseline months and that one month can differ a lot from them.
- A product would add forecasting behind the same interface: forecast runs as data, a
  benchmark to beat, rolling-origin backtests on accumulated vintages.

## Alternatives
- Build C10 as specified: the right design for a product, but weeks of work whose output
  the PoC's questions do not need, and whose backtests the single vintage would weaken.
