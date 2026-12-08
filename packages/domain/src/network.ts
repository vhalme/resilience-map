import type { Quantity } from '@resmap/shared';
import { derivedProvenance, type Rule } from './provenance.ts';

/**
 * Supply-network selection, layout and market balance (SPEC 5, screen 4).
 */

export interface LinkRef {
  from: string;
  to: string;
}

/**
 * Nodes within `steps` links of `start`, following links in both directions. The API
 * passes only links active in the chosen month, so a link seen once years ago doesn't pull
 * its countries in.
 */
export function reachable(start: string, links: readonly LinkRef[], steps: number): Set<string> {
  const adjacent = new Map<string, string[]>();
  const add = (a: string, b: string) => adjacent.set(a, [...(adjacent.get(a) ?? []), b]);
  for (const l of links) {
    add(l.from, l.to);
    add(l.to, l.from);
  }
  const seen = new Set([start]);
  let frontier = [start];
  for (let depth = 0; depth < steps; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const n of adjacent.get(id) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return seen;
}

/**
 * Stage of each material along `input_to` links: gallium 0, wafers 1, amplifiers 2.
 * Longest path in the material graph; cycle-safe (a revisited material keeps its stage).
 */
export function materialStages(
  materials: readonly string[],
  inputTo: readonly { from: string; to: string }[],
): Map<string, number> {
  const stage = new Map(materials.map((m) => [m, 0]));
  // At most |materials| relaxation rounds; a cycle can't run longer than that.
  for (let round = 0; round < materials.length; round++) {
    let changed = false;
    for (const l of inputTo) {
      const s = (stage.get(l.from) ?? 0) + 1;
      if (stage.has(l.to) && s > stage.get(l.to)! && s < materials.length) {
        stage.set(l.to, s);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return stage;
}

export interface LayoutNode {
  id: string;
  kind: 'market' | 'site';
  country: string;
  /** a market's material, or for a site the material it consumes */
  material: string;
}

/**
 * Column by material stage and role, so columns follow the material flow:
 * for stage s, `3s` = other countries' markets, `3s+1` = the focus country's market,
 * `3s+2` = sites using that material. Trade among markets of one material (e.g. between
 * EU members) stays within its column instead of stretching the picture.
 */
export function stageColumn(
  n: LayoutNode,
  focusCountry: string,
  stages: Map<string, number>,
): number {
  const s = stages.get(n.material) ?? 0;
  if (n.kind === 'site') return 3 * s + 2;
  return n.country === focusCountry ? 3 * s + 1 : 3 * s;
}

export const BALANCE_RULE: Rule = { id: 'market-balance', version: 1, name: 'Market balance' };

export interface MarketBalance {
  market: string;
  inflow: Quantity;
  knownDraws: Quantity;
  /**
   * inflow - known draws. Positive: flow no known site accounts for (unattributed).
   * Negative: known sites drew more than came in this month: from stock, or from supply we
   * don't see. Never clipped to zero.
   */
  residual: Quantity;
  /**
   * SPEC C1 consistency check, flagged and never fixed: known sites drew more than came in
   * (central values). Causes: draws from stock, supply we don't see, double counting, a
   * stale figure or a bad match.
   */
  flag: 'draws_exceed_supply' | null;
}

/**
 * Balance of one market for one month from the values on its edges; null without any
 * known inflow.
 */
export function marketBalance(
  market: string,
  inflows: readonly Quantity[],
  draws: readonly Quantity[],
): MarketBalance | null {
  if (inflows.length === 0) return null;
  const unit = inflows[0]!.unit;
  const sum = (qs: readonly Quantity[], pick: (q: Quantity) => number) =>
    qs.reduce((a, q) => a + pick(q), 0);
  // Each figure carries the provenance of its own inputs: real imports stay real even when
  // the known draws are synthetic. Only the residual combines both.
  const total = (qs: readonly Quantity[]): Quantity => ({
    ...derivedProvenance(qs, BALANCE_RULE),
    unit,
    p10: sum(qs, (q) => q.p10),
    p50: sum(qs, (q) => q.p50),
    p90: sum(qs, (q) => q.p90),
  });
  const inflow = total(inflows);
  const knownDraws: Quantity =
    draws.length > 0
      ? total(draws)
      : { ...inflow, p10: 0, p50: 0, p90: 0, confidence: inflow.confidence };
  // Interval subtraction: lowest residual = lowest inflow - highest draws.
  const residual: Quantity = {
    ...derivedProvenance([...inflows, ...draws], BALANCE_RULE),
    unit,
    p10: inflow.p10 - knownDraws.p90,
    p50: inflow.p50 - knownDraws.p50,
    p90: inflow.p90 - knownDraws.p10,
  };
  return {
    market,
    inflow,
    knownDraws,
    residual,
    flag: knownDraws.p50 > inflow.p50 ? 'draws_exceed_supply' : null,
  };
}
