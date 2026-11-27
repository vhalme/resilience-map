import type { Quantity } from '@resmap/shared';
import { QuantitySchema } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { concentration, type OriginFlow } from '../src/index.ts';

// Fixture figures are invented.
function q(p10: number, p50 = p10, p90 = p50, over: Partial<Quantity> = {}): Quantity {
  return {
    p10,
    p50,
    p90,
    unit: 't',
    confidence: 0.9,
    basis: 'reported',
    synthetic: false,
    source: { id: 'fixture', name: 'Fixture' },
    period: { start: '2024-01-01', end: '2024-12-31', fromSource: true },
    receivedAt: '2026-03-01T00:00:00Z',
    ...over,
  };
}

const flow = (origin: string, value: Quantity): OriginFlow => ({ origin, value });

describe('concentration', () => {
  it('computes shares, top origin and HHI for point values', () => {
    const c = concentration([flow('CN', q(70)), flow('JP', q(20)), flow('OTH', q(10))]);
    expect(c.total.p50).toBe(100);
    expect(c.top.origin).toBe('CN');
    expect(c.top.share.p50).toBeCloseTo(0.7);
    expect(c.hhi.p50).toBeCloseTo(5400); // 70² + 20² + 10²
    expect(c.hhi.p10).toBeCloseTo(5400);
    expect(c.hhi.p90).toBeCloseTo(5400);
  });

  it('gives a single supplier an HHI of 10 000 and a share of 1', () => {
    const c = concentration([flow('CN', q(42))]);
    expect(c.hhi.p50).toBeCloseTo(10000);
    expect(c.top.share.p50).toBe(1);
  });

  it('gives n equal suppliers an HHI of 10 000 / n', () => {
    const c = concentration(['A', 'B', 'C', 'D'].map((o) => flow(o, q(5))));
    expect(c.hhi.p50).toBeCloseTo(2500);
  });

  it('bounds a share exactly when inputs are ranges', () => {
    const c = concentration([flow('CN', q(60, 70, 80)), flow('JP', q(20)), flow('OTH', q(10))]);
    const cn = c.shares.find((s) => s.origin === 'CN')!.share;
    expect(cn.p10).toBeCloseTo(60 / 90); // CN low, others high
    expect(cn.p90).toBeCloseTo(80 / 110); // CN high, others low
    expect(cn.p10).toBeLessThanOrEqual(cn.p50);
    expect(cn.p50).toBeLessThanOrEqual(cn.p90);
  });

  it('keeps every result a valid Quantity with derived provenance', () => {
    const c = concentration([
      flow('CN', q(60, 70, 80, { confidence: 0.6, basis: 'inferred' })),
      flow('JP', q(20, 20, 20, { synthetic: true, receivedAt: '2026-05-01T00:00:00Z' })),
    ]);
    for (const value of [c.total, c.hhi, ...c.shares.map((s) => s.share)]) {
      expect(() => QuantitySchema.parse(value)).not.toThrow();
    }
    expect(c.hhi.confidence).toBe(0.6); // weakest input
    expect(c.hhi.basis).toBe('inferred'); // weakest basis
    expect(c.hhi.synthetic).toBe(true); // any synthetic input
    expect(c.hhi.receivedAt).toBe('2026-05-01T00:00:00Z'); // newest input
    expect(c.hhi.source.id).toBe('rule:concentration@1');
  });

  it('marks results from reported inputs as derived', () => {
    const c = concentration([flow('CN', q(70)), flow('JP', q(30))]);
    expect(c.hhi.basis).toBe('derived');
  });

  it('refuses inputs it cannot combine honestly', () => {
    expect(() => concentration([])).toThrow();
    expect(() => concentration([flow('CN', q(0)), flow('JP', q(0))])).toThrow(/zero/);
    expect(() => concentration([flow('CN', q(1)), flow('CN', q(2))])).toThrow(/twice/);
    expect(() => concentration([flow('CN', q(1)), flow('JP', q(2, 2, 2, { unit: 'kg' }))])).toThrow(
      /units/,
    );
    const otherYear = q(5, 5, 5, {
      period: { start: '2023-01-01', end: '2023-12-31', fromSource: true },
    });
    expect(() => concentration([flow('CN', q(1)), flow('JP', otherYear)])).toThrow(/periods/);
  });
});
