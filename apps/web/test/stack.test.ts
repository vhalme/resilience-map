import type { ImportsSeriesResponseBody, Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { seriesOf } from '../src/overview/origins.ts';
import { formatMonth, niceMax, toStacks, trimTrailingEmpty } from '../src/overview/stack.ts';

const q = (p: number): Quantity => ({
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
});

const body: ImportsSeriesResponseBody = {
  market: 'DE',
  material: 'gallium',
  measure: 'volume',
  months: [
    {
      month: '2026-08',
      covered: true,
      total: q(30),
      byOrigin: [
        { origin: 'CN', value: q(20), share: q(0.67) },
        { origin: 'UA', value: q(6), share: q(0.2) },
        { origin: 'GB', value: q(4), share: q(0.13) },
      ],
    },
    { month: '2026-09', covered: false, total: null, byOrigin: [] },
  ],
};

describe('stacks', () => {
  it('folds unnamed origins into Other and keeps named ones', () => {
    const [aug] = toStacks(body);
    expect(aug!.values.CN).toBe(20);
    expect(aug!.values.OTHER).toBe(10);
    expect(aug!.values.RU).toBe(0);
  });

  it('keeps whether a month was loaded', () => {
    expect(toStacks(body).map((s) => s.covered)).toEqual([true, false]);
  });

  it('drops trailing months with no data', () => {
    expect(trimTrailingEmpty(toStacks(body)).map((s) => s.month)).toEqual(['2026-08']);
  });

  it('maps origins to fixed series', () => {
    expect(seriesOf('CN')).toBe('CN');
    expect(seriesOf('UA')).toBe('OTHER');
  });

  it('rounds the axis to a readable maximum', () => {
    expect(niceMax(916)).toBe(1000);
    expect(niceMax(4100)).toBe(5000);
    expect(niceMax(180)).toBe(200);
    expect(niceMax(0)).toBe(1);
  });

  it('formats months', () => {
    expect(formatMonth('2023-08')).toBe('Aug 2023');
  });
});
