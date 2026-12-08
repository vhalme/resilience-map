import type { Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { describeRange, formatCentral, formatPeriod, formatRange } from '../src/format.ts';

const q: Quantity = {
  p10: 13,
  p50: 15.5,
  p90: 18,
  unit: 't/month',
  confidence: 0.5,
  basis: 'inferred',
  synthetic: true,
  source: { id: 'fixture', name: 'Fixture generator (synthetic)' },
  period: { start: '2026-11-01', end: '2026-11-30', fromSource: true },
  receivedAt: '2026-11-20T08:00:00Z',
};

describe('quantity formatting', () => {
  it('shows the central value and the range', () => {
    expect(formatCentral(q)).toBe('15.5 t/month');
    expect(formatRange(q)).toBe('range 13–18');
  });

  it('shows no range for a single figure', () => {
    expect(formatRange({ ...q, p10: 17, p50: 17, p90: 17 })).toBe('');
  });

  it('describes the range in words for screen readers', () => {
    expect(describeRange(q)).toBe('15.5 t/month, likely between 13 and 18');
  });

  it('says when the period was assumed from the received date', () => {
    const assumed = { ...q, period: { ...q.period, fromSource: false } };
    expect(formatPeriod(assumed)).toContain('assumed from the date received');
  });

  it('shows a share as a percentage, not "0.4 share"', () => {
    const share: Quantity = { ...q, p10: 0.4, p50: 0.4, p90: 0.4, unit: 'share' };
    expect(formatCentral(share)).toBe('40%');
    expect(describeRange({ ...share, p10: 0.3, p90: 0.5 })).toBe('40%, likely between 30% and 50%');
  });
});
