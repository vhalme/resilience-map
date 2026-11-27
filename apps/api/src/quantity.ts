import type { Observation } from '@resmap/db';
import type { Quantity } from '@resmap/shared';

/**
 * Phase 0/1 shortcut: a raw observation shown as a Quantity. Its source trust stands in for
 * confidence until C9 derives values through versioned rules.
 */
export function toQuantity(o: Observation, sourceName: string): Quantity {
  return {
    p10: o.p10,
    p50: o.p50,
    p90: o.p90,
    unit: o.unit,
    confidence: o.trust,
    basis: o.basis,
    synthetic: o.synthetic,
    source: { id: o.source_id, name: sourceName },
    period: { start: o.period_start, end: o.period_end, fromSource: o.period_from_source },
    receivedAt: o.received_at.toISOString(),
  };
}
