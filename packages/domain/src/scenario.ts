import { simulate, type SimInput, type SimResult } from './simulate.ts';

/**
 * Baseline and bounds for a scenario run (SPEC C2, C10).
 */

/**
 * Weekly baseline from monthly values: the mean of the months, times 12/52. This is the
 * simplest baseline (C10 baseline v1 without the range); months with no value count as
 * zero only if the caller passes them as zero.
 */
export function weeklyFromMonthly(monthly: readonly number[]): number {
  if (monthly.length === 0) return 0;
  const mean = monthly.reduce((a, v) => a + v, 0) / monthly.length;
  return (mean * 12) / 52;
}

export interface BoundsRun {
  central: SimResult;
  low: SimResult;
  high: SimResult;
}

/** Stock multipliers for the low and high runs (bounds, not quantiles: ADR 0009). */
export const STOCK_LOW = 0.7;
export const STOCK_HIGH = 1.3;

/**
 * The central run plus a low and a high run with less and more stock. Every value then has
 * a range: its lowest and highest across the three runs.
 */
export function simulateWithBounds(input: SimInput): BoundsRun {
  const scaled = (f: number): SimInput => ({
    ...input,
    sites: input.sites.map((s) => ({ ...s, stock: s.stock * f })),
    markets: input.markets.map((m) => ({ ...m, stock: (m.stock ?? 0) * f })),
  });
  return {
    central: simulate(input),
    low: simulate(scaled(STOCK_LOW)),
    high: simulate(scaled(STOCK_HIGH)),
  };
}

/** [lowest, central, highest] of one value across the three runs. */
export function spread(central: number, a: number, b: number): [number, number, number] {
  return [Math.min(central, a, b), central, Math.max(central, a, b)];
}
