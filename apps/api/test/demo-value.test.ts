import type { Observation } from '@resmap/db';
import { FIXTURE_OBSERVATION, parseTradeEdge } from '@resmap/db';
import { QuantitySchema } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import type { ObservationReader } from '../src/app.ts';
import { testApp } from './support/auth.ts';

process.env.NODE_ENV = 'test';

const stored: Observation = {
  id: '1',
  subject_kind: 'edge',
  subject_id: FIXTURE_OBSERVATION.subjectId,
  field: 'volume',
  material_id: 'gallium',
  p10: 13,
  p50: 15.5,
  p90: 18,
  unit: 't/month',
  period_start: '2026-11-01',
  period_end: '2026-11-30',
  period_from_source: true,
  received_at: new Date('2026-11-20T08:00:00Z'),
  source_id: 'fixture-generator',
  trust: 0.5,
  basis: 'inferred',
  synthetic: true,
  request_id: null,
  consent_ref: null,
  external_id: null,
  created_at: new Date('2026-11-20T08:00:00Z'),
};

const reader: ObservationReader = {
  latest: (_k, _id, _f, asOf) => Promise.resolve(asOf >= stored.received_at ? stored : undefined),
  sourceName: () => Promise.resolve('Fixture generator (synthetic)'),
  tradeFlows: () => Promise.resolve([]),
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

describe('GET /api/demo/value', () => {
  it('returns the value as a Quantity with provenance', async () => {
    const res = await testApp(reader).inject('/api/demo/value');
    expect(res.statusCode).toBe(200);
    const body = res.json<{ value: unknown }>();
    const q = QuantitySchema.parse(body.value);
    expect(q).toMatchObject({ p10: 13, p50: 15.5, p90: 18, synthetic: true, basis: 'inferred' });
    expect(q.source.name).toBe('Fixture generator (synthetic)');
    expect(q.receivedAt).toBe('2026-11-20T08:00:00.000Z');
  });

  it('answers 404 as of a date before anything was received', async () => {
    const res = await testApp(reader).inject('/api/demo/value?asOf=2026-11-01T00:00:00Z');
    expect(res.statusCode).toBe(404);
  });

  it('rejects an invalid as-of date', async () => {
    const res = await testApp(reader).inject('/api/demo/value?asOf=yesterday');
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/health', () => {
  it('is ok', async () => {
    const res = await testApp(reader).inject('/api/health');
    expect(res.json()).toEqual({ status: 'ok' });
  });
});
