import type { Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { stockBasis, type SiteResult } from '../src/scenario/model.ts';

// SPEC C2a: the screen says per site whether stock is reported or assumed, with the
// reading's date, age and consent.
const q = (p10: number, p50: number, p90: number, over: Partial<Quantity> = {}): Quantity => ({
  p10,
  p50,
  p90,
  unit: 'kg',
  confidence: 0.8,
  basis: 'reported',
  synthetic: true,
  source: {
    id: 'company:demo@platform',
    name: 'Demo Wafer Works, via the supply-chain platform (synthetic stand-in)',
  },
  period: { start: '2026-12-07', end: '2026-12-07', fromSource: true },
  receivedAt: '2026-12-08T10:00:00.000Z',
  ...over,
});
const site = (initialStock: SiteResult['initialStock']): SiteResult =>
  ({ demand: q(60, 60, 60, { unit: 'kg/week' }), initialStock }) as SiteResult;

describe('stockBasis', () => {
  it('names a reported figure with its range, count date, age, consent and source', () => {
    const s = stockBasis(
      site({
        kind: 'reported',
        stock: q(706, 770, 834),
        rule: 'stock/site@1',
        reading: {
          observationId: '1',
          asOf: '2026-12-07',
          ageWeeks: 0.2,
          consentRef: 'consent-pc17-2026-01',
          used: true,
        },
        note: null,
      }),
    );
    expect(s).toEqual({
      kind: 'reported',
      label: 'Reported stock',
      detail:
        '770 kg (706–834), counted 7 Dec, 0.2 weeks before the run · consent consent-pc17-2026-01 · Demo Wafer Works, via the supply-chain platform (synthetic stand-in)',
    });
  });

  it('names an assumption by its weeks of cover, and why a reading was not used', () => {
    const s = stockBasis(
      site({
        kind: 'assumed',
        stock: q(168, 240, 312, { basis: 'inferred' }),
        rule: 'assumption',
        reading: {
          observationId: '1',
          asOf: '2026-08-20',
          ageWeeks: 14,
          consentRef: 'c',
          used: false,
        },
        note: 'reading of 2026-08-20 too old (14 weeks; limit 13)',
      }),
    );
    expect(s).toEqual({
      kind: 'assumed',
      label: 'Assumed stock',
      detail:
        '240 kg (168–312), 4 weeks of cover · reading of 2026-08-20 too old (14 weeks; limit 13)',
    });
  });

  it('says nothing for runs saved before engine 2', () => {
    expect(stockBasis(site(undefined))).toBeNull();
  });
});
