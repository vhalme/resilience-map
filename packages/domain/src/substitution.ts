import { isEuMember } from './countries.ts';
import type { TradeTotal } from './reexport.ts';

/**
 * Substitute supply (SPEC C3): when it arrives, and how much of it the focus country gets.
 */

/**
 * Weekly availability of a source's spare capacity: nothing before `startWeek`, then a
 * linear ramp over `rampWeeks` to the full weekly spare, then full.
 */
export function rampSchedule(
  fullWeekly: number,
  startWeek: number,
  rampWeeks: number,
  horizon: number,
): number[] {
  return Array.from({ length: horizon }, (_, w) => {
    if (w < startWeek) return 0;
    if (rampWeeks <= 0) return fullWeekly;
    return fullWeekly * Math.min(1, (w - startWeek + 1) / rampWeeks);
  });
}

/**
 * The focus country's share of a source's spare capacity under "existing customers first"
 * (SPEC C3): its purchases from the source / all EU purchases from it. Where the source has
 * no EU customers (idle capacity restarting), the country's share of all EU imports from
 * outside the EU stands in. Returns the share and which rule produced it.
 */
export function customerShare(
  trade: readonly TradeTotal[],
  sources: readonly string[],
  destination: string,
): { share: number; method: 'existing_customers' | 'demand_share' } {
  const sum = (ts: readonly TradeTotal[]) => ts.reduce((a, t) => a + t.kg, 0);
  const fromSources = trade.filter((t) => sources.includes(t.origin) && isEuMember(t.destination));
  const euTotal = sum(fromSources);
  if (euTotal > 0) {
    return {
      share: sum(fromSources.filter((t) => t.destination === destination)) / euTotal,
      method: 'existing_customers',
    };
  }
  const extraEu = trade.filter((t) => isEuMember(t.destination) && !isEuMember(t.origin));
  const total = sum(extraEu);
  return {
    share: total > 0 ? sum(extraEu.filter((t) => t.destination === destination)) / total : 0,
    method: 'demand_share',
  };
}
