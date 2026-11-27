import type { Basis, Quantity } from '@resmap/shared';

/**
 * Provenance of a value computed from other values (ADR 0009):
 * - confidence is capped by the weakest input;
 * - basis is the weakest input's basis, and at least `derived`;
 * - synthetic if any input is synthetic;
 * - received when the newest input was received;
 * - the source is the rule that computed it.
 */

const BASIS_STRENGTH: Record<Basis, number> = { reported: 2, derived: 1, inferred: 0 };

export interface Rule {
  id: string;
  version: number;
  name: string;
}

export function derivedProvenance(
  inputs: readonly Quantity[],
  rule: Rule,
): Omit<Quantity, 'p10' | 'p50' | 'p90' | 'unit'> {
  const first = inputs[0];
  if (!first) throw new Error('a derived value needs at least one input');
  for (const q of inputs) {
    if (q.period.start !== first.period.start || q.period.end !== first.period.end) {
      throw new Error('inputs describe different periods; align them before combining');
    }
  }
  const weakest = inputs.reduce(
    (w, q) => (BASIS_STRENGTH[q.basis] < BASIS_STRENGTH[w] ? q.basis : w),
    first.basis,
  );
  return {
    confidence: Math.min(...inputs.map((q) => q.confidence)),
    basis: BASIS_STRENGTH[weakest] < BASIS_STRENGTH.derived ? weakest : 'derived',
    synthetic: inputs.some((q) => q.synthetic),
    source: { id: `rule:${rule.id}@${rule.version}`, name: `${rule.name} (v${rule.version})` },
    period: {
      start: first.period.start,
      end: first.period.end,
      fromSource: inputs.every((q) => q.period.fromSource),
    },
    receivedAt: inputs
      .map((q) => q.receivedAt)
      .reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)),
  };
}
