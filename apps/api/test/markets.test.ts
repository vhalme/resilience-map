import type { Observation, TradeQuery } from '@resmap/db';
import { parseTradeEdge } from '@resmap/db';
import { QuantitySchema } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import type { ObservationReader } from '../src/app.ts';
import { testApp } from './support/auth.ts';
import { monthRange } from '../src/routes/markets.ts';

process.env.NODE_ENV = 'test';

// Invented observations in the shape the Comext loader writes.
function obs(origin: string, destination: string, kg: number, month = '2026-09'): Observation {
  return {
    id: `${origin}${destination}${month}`,
    subject_kind: 'edge',
    subject_id: `market:${origin}:gallium->market:${destination}:gallium`,
    field: 'volume',
    material_id: 'gallium',
    p10: kg,
    p50: kg,
    p90: kg,
    unit: 'kg/month',
    period_start: `${month}-01`,
    period_end: `${month}-28`,
    period_from_source: true,
    received_at: new Date('2026-11-13T08:58:02Z'),
    source_id: 'eurostat-comext',
    trust: 0.95,
    basis: 'reported',
    synthetic: false,
    request_id: null,
    consent_ref: null,
    external_id: null,
    created_at: new Date('2026-11-27T00:00:00Z'),
  };
}

const stored = [
  obs('CN', 'DE', 14),
  obs('RU', 'DE', 575),
  obs('TW', 'DE', 327),
  obs('FR', 'ES', 5),
  obs('CN', 'DE', 400, '2026-08'),
];

let lastQuery: TradeQuery | undefined;
const reader: ObservationReader = {
  latest: () => Promise.resolve(undefined),
  sourceName: () => Promise.resolve('Eurostat Comext'),
  tradeFlows: (q) => {
    lastQuery = q;
    return Promise.resolve(
      stored.filter((o) => o.period_start >= q.fromMonth && o.period_start <= q.toMonth),
    );
  },
  parseTradeEdge,
  coveredMonths: () => Promise.resolve(new Set<string>()),
  neighbourhood: () => Promise.resolve({ nodes: [], edges: [] }),
  latestForMonth: () => Promise.resolve([]),
  observationsOf: () => Promise.resolve([]),
  startNodes: () => Promise.resolve([]),
  alerts: () => Promise.resolve([]),
  materialLinks: () => Promise.resolve([]),
  countryGraph: () => Promise.resolve({ nodes: [], edges: [], foreign: [] }),
  latestCoveredMonths: () => Promise.resolve([]),
  latestNodeValues: () => Promise.resolve([]),
  latestSiteStock: () => Promise.resolve([]),
  latestForMonths: () => Promise.resolve([]),
  insertScenarioRun: (r) => Promise.resolve(r.id),
  getScenarioRun: () => Promise.resolve(undefined),
};

describe('GET /api/markets/:market/:material/imports', () => {
  it('returns imports by origin with shares and HHI, all as Quantities', async () => {
    const res = await testApp(reader).inject('/api/markets/DE/gallium/imports?month=2026-09');
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      byOrigin: { origin: string; value: unknown; share: unknown }[];
      top: { origin: string };
      total: unknown;
      hhi: unknown;
    }>();
    expect(body.byOrigin.map((o) => o.origin)).toEqual(['RU', 'TW', 'CN']);
    expect(body.top.origin).toBe('RU');
    expect(QuantitySchema.parse(body.total).p50).toBe(916);
    expect(QuantitySchema.parse(body.hhi).basis).toBe('derived');
    expect(lastQuery).toMatchObject({ field: 'volume', fromMonth: '2026-09-01' });
  });

  it('answers 404 for a month with no imports', async () => {
    const res = await testApp(reader).inject('/api/markets/PL/gallium/imports?month=2026-09');
    expect(res.statusCode).toBe(404);
  });

  it('rejects an unknown material and a malformed month', async () => {
    const app = testApp(reader);
    expect((await app.inject('/api/markets/DE/copper/imports?month=2026-09')).statusCode).toBe(400);
    expect((await app.inject('/api/markets/DE/gallium/imports?month=2026-13')).statusCode).toBe(
      400,
    );
  });
});

describe('GET /api/markets/:market/:material/imports/series', () => {
  it('returns every month in the range, with null where nothing was imported', async () => {
    const res = await testApp(reader).inject(
      '/api/markets/DE/gallium/imports/series?from=2026-07&to=2026-09',
    );
    const body = res.json<{ months: { month: string; total: unknown; covered: boolean }[] }>();
    expect(body.months.map((m) => m.month)).toEqual(['2026-07', '2026-08', '2026-09']);
    expect(body.months[0]!.total).toBeNull();
    expect(body.months[0]!).toMatchObject({ covered: false }); // no data, not zero
    expect(body.months[1]!).toMatchObject({ covered: true });
    expect(QuantitySchema.parse(body.months[1]!.total).p50).toBe(400);
  });
});

describe('monthRange', () => {
  it('crosses years', () => {
    expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });
});
