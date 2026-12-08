import type { GraphEdge, GraphNode, Observation } from '@resmap/db';
import { parseTradeEdge } from '@resmap/db';
import { QuantitySchema } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import type { ObservationReader } from '../src/app.ts';
import { testApp } from './support/auth.ts';

process.env.NODE_ENV = 'test';

// Invented graph in the stored shapes: CN -> DE market -> plant (synthetic).
const node = (id: string, kind: 'market' | 'site', synthetic = false): GraphNode => ({
  id,
  kind,
  country: id.includes('CN') ? 'CN' : 'DE',
  material_id: kind === 'market' ? 'gallium' : null,
  company_id: kind === 'site' ? 'company:demo' : null,
  sector_id: kind === 'site' ? 'semiconductors' : null,
  name: id,
  synthetic,
  company_name: kind === 'site' ? 'Demo Wafer Works' : null,
  sector_name: kind === 'site' ? 'Semiconductors' : null,
});
const nodes = [
  node('market:CN:gallium', 'market'),
  node('market:DE:gallium', 'market'),
  node('site:demo-ww-a', 'site', true),
];
const edge = (from: string, to: string, kind: GraphEdge['kind'], synthetic = false): GraphEdge => ({
  id: `${from}->${to}`,
  from_node: from,
  to_node: to,
  material_id: 'gallium',
  kind,
  synthetic,
});
const edges = [
  edge('market:CN:gallium', 'market:DE:gallium', 'trade'),
  edge('market:DE:gallium', 'site:demo-ww-a', 'draw', true),
];
const obs = (subject: string, kg: number, synthetic: boolean): Observation => ({
  id: subject,
  subject_kind: 'edge',
  subject_id: subject,
  field: 'volume',
  material_id: 'gallium',
  p10: kg,
  p50: kg,
  p90: kg,
  unit: 'kg/month',
  period_start: '2026-09-01',
  period_end: '2026-09-30',
  period_from_source: true,
  received_at: new Date('2026-11-13T08:58:02Z'),
  source_id: synthetic ? 'synthetic-generator' : 'eurostat-comext',
  trust: synthetic ? 0.9 : 0.95,
  basis: 'reported',
  synthetic,
  request_id: null,
  consent_ref: null,
  external_id: null,
  created_at: new Date('2026-11-27T00:00:00Z'),
});

const reader: ObservationReader = {
  latest: () => Promise.resolve(undefined),
  sourceName: (id) => Promise.resolve(id),
  tradeFlows: () => Promise.resolve([]),
  parseTradeEdge,
  coveredMonths: () => Promise.resolve(new Set<string>()),
  neighbourhood: (start) =>
    Promise.resolve(
      nodes.some((n) => n.id === start) ? { nodes, edges } : { nodes: [], edges: [] },
    ),
  latestForMonth: () =>
    Promise.resolve([
      obs('market:CN:gallium->market:DE:gallium', 100, false),
      obs('market:DE:gallium->site:demo-ww-a', 730, true),
    ]),
  observationsOf: (q) => Promise.resolve([obs(q.subjectId, 14, false)]),
  startNodes: () => Promise.resolve(nodes),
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

describe('GET /api/network', () => {
  it('lays nodes out by step and attaches this month’s volumes', async () => {
    const res = await testApp(reader).inject(
      '/api/network?node=site:demo-ww-a&steps=2&month=2026-09',
    );
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      nodes: { id: string; column: number }[];
      edges: { id: string; volume: unknown; synthetic: boolean }[];
      balances: { market: string; residual: unknown }[];
    }>();
    const col = Object.fromEntries(body.nodes.map((n) => [n.id, n.column]));
    expect(col).toEqual({ 'market:CN:gallium': 0, 'market:DE:gallium': 1, 'site:demo-ww-a': 2 });
    expect(body.edges).toHaveLength(2);
    expect(QuantitySchema.parse(body.edges[1]!.volume).synthetic).toBe(true);
    const de = body.balances.find((b) => b.market === 'market:DE:gallium')!;
    expect(QuantitySchema.parse(de.residual).p50).toBe(-630); // drawn from stock this month
  });

  it('gives no balance for a market on the edge of the view, where flows are cut off', async () => {
    const res = await testApp(reader).inject(
      '/api/network?node=site:demo-ww-a&steps=1&month=2026-09',
    );
    const body = res.json<{ nodes: { id: string }[]; balances: unknown[] }>();
    expect(body.nodes.map((n) => n.id)).toContain('market:DE:gallium');
    expect(body.balances).toEqual([]);
  });

  it('answers 404 for an unknown node and 400 for too many steps', async () => {
    const app = testApp(reader);
    expect((await app.inject('/api/network?node=nope&month=2026-09')).statusCode).toBe(404);
    expect(
      (await app.inject('/api/network?node=site:demo-ww-a&steps=4&month=2026-09')).statusCode,
    ).toBe(400);
  });
});

describe('GET /api/evidence', () => {
  it('returns the observations behind a subject as Quantities', async () => {
    const res = await testApp(reader).inject(
      '/api/evidence?subject=market:CN:gallium->market:DE:gallium',
    );
    const body = res.json<{ observations: { value: unknown }[] }>();
    expect(QuantitySchema.parse(body.observations[0]!.value).p50).toBe(14);
  });
});
