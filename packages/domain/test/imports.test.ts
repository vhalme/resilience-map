import type { Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { EU27, importsInto, type TradeFlow } from '../src/index.ts';

// Invented figures in the shape of Comext observations.
function kg(p: number, over: Partial<Quantity> = {}): Quantity {
  return {
    p10: p,
    p50: p,
    p90: p,
    unit: 'kg/month',
    confidence: 0.95,
    basis: 'reported',
    synthetic: false,
    source: { id: 'eurostat-comext', name: 'Eurostat Comext' },
    period: { start: '2026-09-01', end: '2026-09-30', fromSource: true },
    receivedAt: '2026-11-13T08:58:02Z',
    ...over,
  };
}

const flows: TradeFlow[] = [
  { origin: 'CN', destination: 'DE', value: kg(14) },
  { origin: 'RU', destination: 'DE', value: kg(575) },
  { origin: 'TW', destination: 'DE', value: kg(327) },
  { origin: 'TW', destination: 'IT', value: kg(10) },
  { origin: 'FR', destination: 'ES', value: kg(5) }, // intra-EU
  { origin: 'DE', destination: 'CZ', value: kg(3) }, // intra-EU
];

describe('importsInto', () => {
  it('counts every origin for a country market, largest first', () => {
    const de = importsInto('DE', flows)!;
    expect(de.byOrigin.map((f) => f.origin)).toEqual(['RU', 'TW', 'CN']);
    expect(de.total.p50).toBe(916);
    expect(de.top.origin).toBe('RU');
    expect(de.byOrigin[0]!.value.basis).toBe('reported'); // passed through, not re-derived
  });

  it('includes imports from other EU members for a country market', () => {
    expect(importsInto('ES', flows)!.byOrigin.map((f) => f.origin)).toEqual(['FR']);
  });

  it('sums EU imports from outside the EU only, across members', () => {
    const eu = importsInto('EU', flows)!;
    const tw = eu.byOrigin.find((f) => f.origin === 'TW')!;
    expect(tw.value.p50).toBe(337); // DE 327 + IT 10
    expect(tw.value.basis).toBe('derived');
    expect(tw.value.source.id).toBe('rule:eu-extra-imports@1');
    expect(eu.byOrigin.some((f) => (EU27 as readonly string[]).includes(f.origin))).toBe(false);
    expect(eu.total.p50).toBe(14 + 575 + 337);
  });

  it('returns null for a market with no imports, or only zero quantities', () => {
    expect(importsInto('PL', flows)).toBeNull();
    expect(importsInto('DE', [{ origin: 'CN', destination: 'DE', value: kg(0) }])).toBeNull();
  });
});
