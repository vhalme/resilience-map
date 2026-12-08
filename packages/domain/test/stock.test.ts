import { describe, expect, it } from 'vitest';
import { siteStock, STOCK_RULE, stockHalfWidth, type StockReading } from '../src/index.ts';

// SPEC C2a acceptance: the age rule `stock/site` v1.
const T = new Date('2026-12-08T00:00:00Z');
const reading = (asOf: string, kg: number, received = `${asOf}T12:00:00Z`): StockReading => ({
  id: `obs-${asOf}-${received}`,
  siteId: 'site:a',
  kg,
  asOf,
  receivedAt: new Date(received),
  trust: 0.8,
});

describe('stock/site v1', () => {
  it('half-width is 5% fresh, 19% at 4 weeks, about 30% at the 13-week cut-off', () => {
    expect(stockHalfWidth(0)).toBeCloseTo(0.05);
    expect(stockHalfWidth(4)).toBeCloseTo(0.19);
    expect(stockHalfWidth(13)).toBeCloseTo(0.302, 3);
    expect(STOCK_RULE.maxAgeWeeks).toBe(13);
  });

  it('takes the latest reading by date among those received by the run date', () => {
    const readings = [
      reading('2026-11-24', 700),
      reading('2026-12-01', 760),
      // counted later but received after T: a run at T cannot have known it
      reading('2026-12-07', 999, '2026-12-08T09:00:00Z'),
      reading('2026-11-10', 500, '2026-12-02T00:00:00Z'), // a late report of an older count
    ];
    const s = siteStock('site:a', readings, T);
    expect(s.kind).toBe('reported');
    if (s.kind !== 'reported') return;
    expect(s.kg).toBe(760);
    expect(s.ageWeeks).toBe(1);
    expect(s.low).toBeCloseTo(760 * 0.88);
    expect(s.high).toBeCloseTo(760 * 1.12);
  });

  it('carries the figure forward unchanged, and leaves confidence to the reporter', () => {
    const s = siteStock('site:a', [reading('2026-11-10', 640)], T);
    if (s.kind !== 'reported') throw new Error('expected reported');
    expect(s.kg).toBe(640);
    expect(s.ageWeeks).toBe(4);
    expect(s.halfWidth).toBeCloseTo(0.19);
    expect(s.reading.trust).toBe(0.8); // the rule never lowers it
  });

  it('is not used after 13 weeks: the site falls back to the assumption, saying why', () => {
    expect(siteStock('site:a', [reading('2026-09-08', 640)], T)).toMatchObject({
      kind: 'reported',
      ageWeeks: 13,
    });
    expect(siteStock('site:a', [reading('2026-09-07', 640)], T)).toMatchObject({
      kind: 'assumed',
      reason: 'too_old',
    });
  });

  it('a site without readings, or with only another site’s, is assumed', () => {
    expect(siteStock('site:a', [], T)).toEqual({ kind: 'assumed', reason: 'no_reading' });
    expect(siteStock('site:b', [reading('2026-12-01', 760)], T)).toEqual({
      kind: 'assumed',
      reason: 'no_reading',
    });
  });
});
