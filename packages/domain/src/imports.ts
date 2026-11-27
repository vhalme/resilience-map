import type { Quantity } from '@resmap/shared';
import { concentration, type Concentration, type OriginFlow } from './concentration.ts';
import { isEuMember } from './countries.ts';
import { derivedProvenance, type Rule } from './provenance.ts';

/**
 * Imports into one market for one period, by origin (SPEC C1).
 *
 * - A country market counts every origin, including other EU members.
 * - The EU market is the sum over member states of imports from **outside** the EU only;
 *   trade between members is internal to it and would double count.
 */

export const EU_MARKET = 'EU';
export const EU_IMPORTS_RULE: Rule = {
  id: 'eu-extra-imports',
  version: 1,
  name: 'EU imports from outside the EU',
};

export interface TradeFlow {
  origin: string;
  destination: string;
  value: Quantity;
}

export interface MarketImports extends Concentration {
  market: string;
  byOrigin: OriginFlow[];
}

export function importsInto(market: string, flows: readonly TradeFlow[]): MarketImports | null {
  const relevant =
    market === EU_MARKET
      ? flows.filter((f) => isEuMember(f.destination) && !isEuMember(f.origin))
      : flows.filter((f) => f.destination === market);

  const byOrigin = groupByOrigin(relevant, market === EU_MARKET);
  if (byOrigin.length === 0 || byOrigin.every((f) => f.value.p50 === 0)) return null;
  byOrigin.sort((a, b) => b.value.p50 - a.value.p50);
  return { market, byOrigin, ...concentration(byOrigin) };
}

/** Sums flows from the same origin (only needed for the EU market, across members). */
function groupByOrigin(flows: readonly TradeFlow[], derived: boolean): OriginFlow[] {
  const groups = new Map<string, Quantity[]>();
  for (const f of flows) groups.set(f.origin, [...(groups.get(f.origin) ?? []), f.value]);
  return [...groups].map(([origin, values]) => {
    if (values.length === 1 && !derived) return { origin, value: values[0]! };
    const sum = (pick: (q: Quantity) => number) => values.reduce((a, q) => a + pick(q), 0);
    return {
      origin,
      value: {
        ...derivedProvenance(values, EU_IMPORTS_RULE),
        p10: sum((q) => q.p10),
        p50: sum((q) => q.p50),
        p90: sum((q) => q.p90),
        unit: values[0]!.unit,
      },
    };
  });
}
