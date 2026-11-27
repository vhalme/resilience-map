import type { Quantity } from '@resmap/shared';
import { derivedProvenance, type Rule } from './provenance.ts';

/**
 * Supply-network layout and market balance (SPEC 5, screen 4).
 */

export interface LinkRef {
  from: string;
  to: string;
}

/**
 * Column per node: the longest path to it from any source within the shown subgraph, so
 * columns follow the material flow (origins -> market -> users -> next market ...), not
 * the distance from wherever the user started. Cycle-safe: an edge that closes a cycle is
 * ignored for layout (DFS back edge), and every node still gets a column.
 */
export function columns(
  nodeIds: readonly string[],
  links: readonly LinkRef[],
): Map<string, number> {
  const ids = new Set(nodeIds);
  const out = new Map<string, string[]>();
  for (const id of ids) out.set(id, []);
  for (const l of links) if (ids.has(l.from) && ids.has(l.to)) out.get(l.from)!.push(l.to);

  // Drop back edges found by depth-first search, leaving a DAG.
  const state = new Map<string, 'open' | 'done'>();
  const dag = new Map<string, string[]>();
  const visit = (id: string) => {
    state.set(id, 'open');
    const kept: string[] = [];
    for (const next of out.get(id)!) {
      if (state.get(next) === 'open') continue; // back edge: closes a cycle
      kept.push(next);
      if (!state.has(next)) visit(next);
    }
    dag.set(id, kept);
    state.set(id, 'done');
  };
  for (const id of [...ids].sort()) if (!state.has(id)) visit(id);

  // Longest path from a source, in topological order (Kahn).
  const indegree = new Map([...ids].map((id) => [id, 0]));
  for (const targets of dag.values())
    for (const t of targets) indegree.set(t, indegree.get(t)! + 1);
  const col = new Map([...ids].map((id) => [id, 0]));
  const queue = [...ids].filter((id) => indegree.get(id) === 0).sort();
  while (queue.length) {
    const id = queue.shift()!;
    for (const t of dag.get(id)!) {
      col.set(t, Math.max(col.get(t)!, col.get(id)! + 1));
      indegree.set(t, indegree.get(t)! - 1);
      if (indegree.get(t) === 0) queue.push(t);
    }
  }
  return col;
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
}

/**
 * Balance of one market for one month from the values on its edges. Missing values count
 * as absent (not zero) only when there are none at all: a market with no known inflow gets
 * no balance.
 */
export function marketBalance(
  market: string,
  inflows: readonly Quantity[],
  draws: readonly Quantity[],
): MarketBalance | null {
  if (inflows.length === 0) return null;
  const all = [...inflows, ...draws];
  const prov = derivedProvenance(all, BALANCE_RULE);
  const unit = inflows[0]!.unit;
  const sum = (qs: readonly Quantity[], pick: (q: Quantity) => number) =>
    qs.reduce((a, q) => a + pick(q), 0);
  const inflow = {
    ...prov,
    unit,
    p10: sum(inflows, (q) => q.p10),
    p50: sum(inflows, (q) => q.p50),
    p90: sum(inflows, (q) => q.p90),
  };
  const knownDraws = {
    ...prov,
    unit,
    p10: sum(draws, (q) => q.p10),
    p50: sum(draws, (q) => q.p50),
    p90: sum(draws, (q) => q.p90),
  };
  // Interval subtraction: lowest residual = lowest inflow - highest draws.
  const residual = {
    ...prov,
    unit,
    p10: inflow.p10 - knownDraws.p90,
    p50: inflow.p50 - knownDraws.p50,
    p90: inflow.p90 - knownDraws.p10,
  };
  return { market, inflow, knownDraws, residual };
}
