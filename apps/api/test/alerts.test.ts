import type { AlertRow } from '@resmap/db';
import { AlertsResponse } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import type { ObservationReader } from '../src/app.ts';
import { OWNER, testApp } from './support/auth.ts';

process.env.NODE_ENV = 'test';

// SPEC C6: alerts as the analyst sees them; figures only as Quantities, only when stated.

const row = (over: Partial<AlertRow>): AlertRow => ({
  id: '1',
  type: 'export_restriction',
  country: 'CN',
  product: 'gallium',
  effective_from: '2026-07-01',
  stated_share: 0.4,
  stated_capacity_t: null,
  quote: 'From 1 July 2026, China will cap exports of gallium at 40% of 2025 volumes.',
  confidence: 0.5,
  period_from_source: true,
  synthetic: true,
  model: 'claude-sonnet-5-5',
  prompt_version: 'news@1',
  extracted_at: new Date('2026-12-08T10:00:00Z'),
  item_id: 'syn-04-quota',
  title: 'Gallium exports capped',
  url: null,
  published: '2026-06-10',
  source_id: 'synthetic-news',
  source_name: 'Synthetic news items (eval)',
  licence: null,
  ...over,
});

const rows = [
  row({}),
  row({
    id: '2',
    type: 'export_restriction',
    country: 'CN',
    stated_share: null,
    effective_from: null,
    period_from_source: false,
    confidence: 0.35,
  }),
  row({ id: '3', country: 'TW', product: 'gaas_wafer', stated_share: null }),
  row({
    id: '4',
    type: 'capacity_change',
    country: 'KZ',
    stated_share: null,
    stated_capacity_t: 20,
  }),
];
// The route reads alerts only; any other reader method would be a test failure
const reader = { alerts: () => Promise.resolve(rows) } as unknown as ObservationReader;

describe('GET /api/alerts', () => {
  it('serves stated figures as Quantities with their provenance, basis inferred', async () => {
    const res = await testApp(reader).inject('/api/alerts');
    expect(res.statusCode).toBe(200);
    const { alerts } = AlertsResponse.parse(res.json());
    expect(alerts[0]!.stated.share).toMatchObject({
      p50: 0.4,
      unit: 'share',
      basis: 'inferred',
      synthetic: true,
      period: { start: '2026-07-01', fromSource: true },
    });
    expect(alerts[3]!.stated.capacity).toMatchObject({ p50: 20000, unit: 'kg/year' });
    expect(alerts[0]!.confidence).toBe('0.5');
  });

  it('prefills a scenario for gallium export restrictions only, saying when the share is assumed', async () => {
    const { alerts } = AlertsResponse.parse((await testApp(reader).inject('/api/alerts')).json());
    expect(alerts.map((a) => a.scenario)).toEqual([
      { origin: 'CN', remaining: '0.4', remainingFrom: 'stated' },
      { origin: 'CN', remaining: '0', remainingFrom: 'assumed' },
      null, // GaAs wafers: the engine does not model them as a shock
      null, // capacity: not a shock
    ]);
    // No date in the item: the publication date stands in, and the alert says so
    expect(alerts[1]!.effectiveFrom).toBeNull();
  });

  it('is for analysts only', async () => {
    const res = await testApp(reader, null).inject('/api/alerts');
    expect(res.statusCode).toBe(401);
    expect((await testApp(reader, OWNER).inject('/api/alerts')).statusCode).toBe(403);
  });
});
