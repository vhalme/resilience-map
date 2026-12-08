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
- A product would add forecasting behind the same interface: forecast runs as data, a
  benchmark to beat, rolling-origin backtests on accumulated vintages.

## Alternatives
- Build C10 as specified: the right design for a product, but weeks of work whose output
  the PoC's questions do not need, and whose backtests the single vintage would weaken.
