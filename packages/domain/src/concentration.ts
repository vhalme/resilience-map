import type { Quantity } from '@resmap/shared';
import { derivedProvenance, type Rule } from './provenance.ts';

/**
 * Import concentration of one market (SPEC C1): each origin's share, the top origin, and
 * the Herfindahl-Hirschman index (HHI, 0-10 000: the sum of squared percentage shares;
 * 10 000 means a single supplier).
 *
 * Ranges:
 * - A share's bounds are exact: lowest when this origin is at its P10 and all others at
 *   their P90, highest the other way round.
 * - HHI's bounds are approximate: evaluated with the top origin low and the rest high, and
 *   the reverse. They are bounds, not quantiles (ADR 0009). With plain reported inputs, as
 *   from BACI, every result is a single figure.
 */

export const CONCENTRATION_RULE: Rule = {
  id: 'concentration',
  version: 1,
  name: 'Import concentration',
};

export interface OriginFlow {
  origin: string;
  value: Quantity;
}

export interface OriginShare {
  origin: string;
  share: Quantity;
}

export interface Concentration {
  total: Quantity;
  shares: OriginShare[];
  top: OriginShare;
  hhi: Quantity;
}

export function concentration(flows: readonly OriginFlow[]): Concentration {
  if (flows.length === 0) throw new Error('no flows');
  const units = new Set(flows.map((f) => f.value.unit));
  if (units.size !== 1) throw new Error(`flows in different units: ${[...units].join(', ')}`);
  const seen = new Set<string>();
  for (const f of flows) {
    if (seen.has(f.origin)) throw new Error(`origin listed twice: ${f.origin}`);
    seen.add(f.origin);
    if (f.value.p10 < 0) throw new Error(`negative flow from ${f.origin}`);
  }

  const values = flows.map((f) => f.value);
  const sum = (pick: (q: Quantity) => number) => values.reduce((a, q) => a + pick(q), 0);
  const totalLow = sum((q) => q.p10);
  const totalMid = sum((q) => q.p50);
  const totalHigh = sum((q) => q.p90);
  if (totalMid <= 0) throw new Error('total flow is zero; concentration is undefined');

  const prov = derivedProvenance(values, CONCENTRATION_RULE);
  const unit = values[0]!.unit;
  const total: Quantity = { ...prov, p10: totalLow, p50: totalMid, p90: totalHigh, unit };

  const shares: OriginShare[] = flows.map((f) => {
    const { p10, p50, p90 } = f.value;
    const othersLow = totalLow - p10;
    const othersHigh = totalHigh - p90;
    const low = p10 + othersHigh > 0 ? p10 / (p10 + othersHigh) : 0;
    const high = p90 + othersLow > 0 ? p90 / (p90 + othersLow) : 0;
    return {
      origin: f.origin,
      share: { ...prov, p10: low, p50: p50 / totalMid, p90: high, unit: 'share' },
    };
  });

  const top = shares.reduce((a, b) => (b.share.p50 > a.share.p50 ? b : a));
  const topIndex = flows.findIndex((f) => f.origin === top.origin);

  const hhiOf = (vals: number[]) => {
    const t = vals.reduce((a, v) => a + v, 0);
    return t > 0 ? vals.reduce((a, v) => a + ((100 * v) / t) ** 2, 0) : 0;
  };
  const hhiMid = hhiOf(values.map((q) => q.p50));
  const hhiTopHigh = hhiOf(values.map((q, i) => (i === topIndex ? q.p90 : q.p10)));
  const hhiTopLow = hhiOf(values.map((q, i) => (i === topIndex ? q.p10 : q.p90)));
  const hhi: Quantity = {
    ...prov,
    p10: Math.min(hhiMid, hhiTopLow),
    p50: hhiMid,
    p90: Math.max(hhiMid, hhiTopHigh),
    unit: 'HHI',
  };

  return { total, shares, top, hhi };
}
