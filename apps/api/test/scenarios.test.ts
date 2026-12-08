import type {
  CountryNode,
  GraphEdge,
  GraphNode,
  Observation,
  ScenarioRun,
  StockObservation,
} from '@resmap/db';
import { parseTradeEdge } from '@resmap/db';
import { ScenarioRequest, ScenarioResponse, type ScenarioResponseBody } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import type { ObservationReader } from '../src/app.ts';
import { ANALYST_A, ANALYST_B, testApp } from './support/auth.ts';
import { loadScenarioData, runScenario } from '../src/scenario/service.ts';

process.env.NODE_ENV = 'test';

// Invented network: CN 300 + JP 100 kg/month into Germany's gallium market; a synthetic
// plant draws 260 (65%) and outputs wafers; a synthetic radar maker (priority) draws 200.
const market = (country: string, material: string): CountryNode => ({
  id: `market:${country}:${material}`,
  kind: 'market',
  country,
  material_id: material,
  company_id: null,
  sector_id: null,
  name: `${country} ${material}`,
  synthetic: false,
  company_name: null,
  sector_name: null,
  sector_priority: null,
});
const site = (id: string, sector: string, priority: boolean): CountryNode => ({
  id,
  kind: 'site',
  country: 'DE',
  material_id: null,
  company_id: 'company:demo',
  sector_id: sector,
  name: `Demo ${id}`,
  synthetic: true,
  company_name: 'Demo Co',
  sector_name: sector,
  sector_priority: priority,
});
const edge = (
  from: string,
  to: string,
  kind: GraphEdge['kind'],
  material: string,
  synthetic = false,
): GraphEdge => ({
  id: `${from}->${to}`,
  from_node: from,
  to_node: to,
  material_id: material,
  kind,
  synthetic,
});

const nodes = [
  market('DE', 'gallium'),
  market('DE', 'gaas_wafer'),
  site('site:plant', 'semiconductors', false),
  site('site:radar', 'defence', true),
];
const foreign: GraphNode[] = [market('CN', 'gallium'), market('JP', 'gallium')];
const edges = [
  edge('market:CN:gallium', 'market:DE:gallium', 'trade', 'gallium'),
  edge('market:JP:gallium', 'market:DE:gallium', 'trade', 'gallium'),
  edge('market:DE:gallium', 'site:plant', 'draw', 'gallium', true),
  edge('site:plant', 'market:DE:gaas_wafer', 'output', 'gaas_wafer', true),
  edge('market:DE:gaas_wafer', 'site:radar', 'draw', 'gaas_wafer', true),
];
const monthly: Record<string, number> = {
  'market:CN:gallium->market:DE:gallium': 300,
  'market:JP:gallium->market:DE:gallium': 100,
  'market:DE:gallium->site:plant': 260,
  'site:plant->market:DE:gaas_wafer': 260,
  'market:DE:gaas_wafer->site:radar': 200,
};
const months = ['2026-08-01', '2026-09-01'];
const obs = (subject: string, month: string): Observation => ({
  id: `${subject}${month}`,
  subject_kind: 'edge',
  subject_id: subject,
  field: 'volume',
  material_id: 'gallium',
  p10: monthly[subject]!,
  p50: monthly[subject]!,
  p90: monthly[subject]!,
  unit: 'kg/month',
  period_start: month,
  period_end: month,
  period_from_source: true,
  received_at: new Date('2026-11-13T08:58:02Z'),
  source_id: 'eurostat-comext',
  trust: subject.includes('site:') ? 0.9 : 0.95,
  basis: 'reported',
  synthetic: subject.includes('site:'),
  request_id: null,
  consent_ref: null,
  external_id: null,
  created_at: new Date('2026-11-27T00:00:00Z'),
});

// All trade in the baseline months, for tracing re-exports.
const tradeObs = (subject: string, kg: number, month: string): Observation => ({
  ...obs('market:CN:gallium->market:DE:gallium', month),
  id: `${subject}${month}`,
  subject_id: subject,
  p10: kg,
  p50: kg,
  p90: kg,
});
const trade = months.flatMap((m) => [
  tradeObs('market:CN:gallium->market:DE:gallium', 300, m),
  tradeObs('market:JP:gallium->market:DE:gallium', 100, m),
]);

/** Stock readings the reader knows (SPEC C2a); tests set and reset them. */
let stockReadings: StockObservation[] = [];

const stored = new Map<string, ScenarioRun>();
const reader: ObservationReader = {
  latest: () => Promise.resolve(undefined),
  sourceName: (id) => Promise.resolve(id),
  tradeFlows: () => Promise.resolve(trade),
  parseTradeEdge,
  coveredMonths: () => Promise.resolve(new Set<string>()),
  neighbourhood: () => Promise.resolve({ nodes: [], edges: [] }),
  latestForMonth: () => Promise.resolve([]),
  observationsOf: () => Promise.resolve([]),
  startNodes: () => Promise.resolve([]),
  alerts: () => Promise.resolve([]),
  materialLinks: () => Promise.resolve([{ from: 'gallium', to: 'gaas_wafer' }]),
  countryGraph: () => Promise.resolve({ nodes, edges, foreign }),
  latestCoveredMonths: () => Promise.resolve(months),
  latestNodeValues: () => Promise.resolve([]),
  // Mirrors the database: only readings received by the run date
  latestSiteStock: (q) =>
    Promise.resolve(stockReadings.filter((o) => new Date(o.received_at) <= q.asOf)),
  latestForMonths: () => Promise.resolve(edges.flatMap((e) => months.map((m) => obs(e.id, m)))),
  insertScenarioRun: (r) => {
    stored.set(r.id, {
      id: r.id,
      tenant: r.tenant,
      created_at: new Date(),
      created_by: r.createdBy,
      as_of: r.asOf,
      engine_version: r.engineVersion,
      assumptions: r.assumptions,
      result: JSON.parse(JSON.stringify(r.result)) as unknown,
    });
    return Promise.resolve(r.id);
  },
  // Mirrors the database: another tenant's run looks like no run (RLS is tested in db/test)
  getScenarioRun: (id, actor) =>
    Promise.resolve(stored.get(id)?.tenant === actor.tenant ? stored.get(id) : undefined),
};

const request = {
  shock: { origin: 'CN', remaining: 0 },
  rule: 'pro_rata',
  horizon: 12,
  asOf: '2026-11-27T00:00:00Z',
};

async function post(payload: Record<string, unknown>) {
  const res = await testApp(reader).inject({ method: 'POST', url: '/api/scenarios', payload });
  // Parsing validates the response against the contract as well as typing it.
  const body: ScenarioResponseBody = ScenarioResponse.parse(res.json());
  return { status: res.statusCode, body };
}

describe('POST /api/scenarios', () => {
  it('stops China, keeps Japan, and names who runs short when', async () => {
    const { status, body } = await post(request);
    expect(status).toBe(201);
    const cn = body.inflows.find((f) => f.origin === 'CN')!;
    expect(cn.shocked).toBe(true);
    expect(body.inflows.find((f) => f.origin === 'JP')!.shocked).toBe(false);
    // 400 kg/month in, the plant draws 260: 140 unattributed buyers share the loss
    expect(body.sites.map((s) => s.kind).sort()).toEqual([
      'site',
      'site',
      'unattributed',
      'unattributed',
    ]);
    const plant = body.sites.find((s) => s.id === 'site:plant')!;
    expect(plant.synthetic).toBe(true);
    // Japan still delivers 25% of supply, so pro rata the plant loses 75% of its intake:
    // 4 weeks of stock (the default) last 4 / 0.75 = 5.3 weeks -> first short in week 5.
    expect(plant.timeToSurvive!.p50).toBe(5);
    expect(plant.timeToSurvive!.p10).toBeLessThan(plant.timeToSurvive!.p90); // bounds
    expect(plant.weeks[0]!.short.basis).toBe('inferred'); // model output
  });

  it('serves priority users first when the rule says so', async () => {
    const pro = await post({
      ...request,
      stockWeeks: { semiconductors: 0, defence: 0, unattributed: 0 },
    });
    const pri = await post({
      ...request,
      rule: 'priority',
      stockWeeks: { semiconductors: 0, defence: 0, unattributed: 0 },
    });
    const radarShort = (b: ScenarioResponseBody) =>
      b.sites.find((s) => s.id === 'site:radar')!.weeks[0]!.short.p50;
    expect(radarShort(pri.body)).toBeLessThan(radarShort(pro.body));
  });

  it('answers 422 when no data is loaded', async () => {
    const empty = { ...reader, latestCoveredMonths: () => Promise.resolve([]) };
    const res = await testApp(empty).inject({
      method: 'POST',
      url: '/api/scenarios',
      payload: request,
    });
    expect(res.statusCode).toBe(422);
  });
});

describe('re-exports (decision 2026-11-27, option B)', () => {
  it('reports each inflow’s traced share; a non-EU supplier is its own source', async () => {
    const { body } = await post(request);
    const cn = body.inflows.find((f) => f.origin === 'CN')!;
    expect([cn.originShare.p50, cn.shareMethod, cn.originShare.basis]).toEqual([
      1,
      'direct',
      'reported',
    ]);
    expect(body.inflows.find((f) => f.origin === 'JP')!.shareMethod).toBe('none');
    expect(body.assumptions.reexports).toBe('adjust');
  });
});

describe('substitution (C3)', () => {
  // Invented USGS-style figures: Japan has 10 t/year capacity and produces 3 t.
  const node = (subject: string, field: string, kg: number): Observation => ({
    ...obs('market:CN:gallium->market:DE:gallium', '2025-01-01'),
    id: `${subject}${field}`,
    subject_kind: 'node',
    subject_id: subject,
    field,
    p10: kg,
    p50: kg,
    p90: kg,
    unit: 'kg/year',
    source_id: 'usgs-mcs-2026',
    trust: 0.6,
    synthetic: false,
  });
  const withCapacity: ObservationReader = {
    ...reader,
    latestNodeValues: () =>
      Promise.resolve([
        node('market:JP:gallium', 'capacity', 10_000),
        node('market:JP:gallium', 'production', 3_000),
        node('market:CN:gallium', 'capacity', 1_600_000), // the shocked origin: never a substitute
        // idle capacity in a pool that includes the focus country itself
        node('countries:DE+HU:gallium', 'capacity', 50_000),
      ]),
  };
  async function run(payload: Record<string, unknown>) {
    const res = await testApp(withCapacity).inject({
      method: 'POST',
      url: '/api/scenarios',
      payload,
    });
    return ScenarioResponse.parse(res.json());
  }

  it('offers spare capacity, never the shocked origin, ramping from its start week', async () => {
    const body = await run({ ...request, stockWeeks: { semiconductors: 0, unattributed: 0 } });
    expect(body.substitutes.map((x) => x.countries).sort()).toEqual([['DE', 'HU'], ['JP']]);
    const jp = body.substitutes.find((x) => x.countries[0] === 'JP')!;
    expect(jp.spareYearly.p50).toBe(7_000);
    expect(jp.shareMethod).toBe('existing_customers');
    expect(jp.weeks[jp.startWeek - 1]!.available.p50).toBe(0);
    expect(jp.weeks[jp.startWeek]!.available.p50).toBeGreaterThan(0);
  });

  it('shares idle capacity by demand, not by past (re-)exports', async () => {
    const body = await run(request);
    const idle = body.substitutes.find((x) => x.idle)!;
    expect(idle.shareMethod).toBe('demand_share');
    expect(idle.share.p50).toBeGreaterThan(0);
  });

  it('closes part of the gap only after buyers are qualified', async () => {
    const body = await run({ ...request, stockWeeks: { semiconductors: 0, unattributed: 0 } });
    const plant = body.sites.find((x) => x.id === 'site:plant')!;
    expect(plant.qualifiedFromWeek).toBe(8); // semiconductors default
    expect(plant.timeToRecover!.p50).toBeGreaterThanOrEqual(8);
    const gallium = body.gaps.find((g) => g.material === 'gallium')!;
    const last = request.horizon - 1;
    expect(gallium.weeks[last]!.short.p50).toBeLessThan(gallium.weeksWithout[last]!.short.p50);
    expect(gallium.weeks[2]!.short.p50).toBeCloseTo(gallium.weeksWithout[2]!.short.p50);
  });

  it('can be switched off', async () => {
    const body = await run({ ...request, substitutes: false });
    expect(body.substitutes).toEqual([]);
  });
});

describe('tenants (ADR 0017)', () => {
  it('a run is stored for the caller’s tenant and user', async () => {
    const { body } = await post(request);
    expect(stored.get(body.id)).toMatchObject({
      tenant: ANALYST_A.tenant,
      created_by: ANALYST_A.userId,
    });
  });

  it('another tenant gets 404 for the run, not 403', async () => {
    const { body } = await post(request);
    expect((await testApp(reader, ANALYST_B).inject(`/api/scenarios/${body.id}`)).statusCode).toBe(
      404,
    );
    expect((await testApp(reader, ANALYST_A).inject(`/api/scenarios/${body.id}`)).statusCode).toBe(
      200,
    );
  });

  it('an analyst account without a tenant may not run or open scenarios', async () => {
    const noTenant = { ...ANALYST_A, tenant: null };
    const res = await testApp(reader, noTenant).inject({
      method: 'POST',
      url: '/api/scenarios',
      payload: request,
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('reproducibility (SPEC C2: reopening recomputes identical results)', () => {
  it('recomputes a stored run from its stored assumptions to the same result', async () => {
    const { body } = await post(request);
    const run = stored.get(body.id)!;
    const assumptions = ScenarioRequest.parse(run.assumptions);
    const asOf = new Date(assumptions.asOf!);
    const again = runScenario(await loadScenarioData(reader, assumptions, asOf), assumptions, {
      id: body.id,
      asOf,
    });
    expect(JSON.parse(JSON.stringify(again))).toEqual(run.result);

    const reopened = await testApp(reader).inject(`/api/scenarios/${body.id}`);
    expect(reopened.json()).toEqual(run.result);
  });
});

describe('reported site stock (SPEC C2a)', () => {
  // A consented reading for the plant, as ingest stores it; the run is as of 2026-11-27
  const reading = (asOf: string, kg: number, received: string): StockObservation => ({
    ...obs('market:CN:gallium->market:DE:gallium', '2026-09-01'),
    id: `stock-${asOf}-${received}`,
    subject_kind: 'node',
    subject_id: 'site:plant',
    field: 'stock',
    p10: kg,
    p50: kg,
    p90: kg,
    unit: 'kg',
    period_start: asOf,
    period_end: asOf,
    received_at: new Date(received),
    source_id: 'company:demo@platform',
    source_name: 'Demo Co, via the supply-chain platform (synthetic stand-in)',
    trust: 0.8,
    synthetic: true,
    consent_ref: 'consent-demo-1',
    external_id: `platform:${asOf}`,
  });
  const site = (b: ScenarioResponseBody, id: string) => b.sites.find((s) => s.id === id)!;
  const run = async (readings: StockObservation[]) => {
    stockReadings = readings;
    try {
      return (await post(request)).body;
    } finally {
      stockReadings = [];
    }
  };

  it('with no readings, every site is assumed with the shared bounds: today’s run', async () => {
    const body = await run([]);
    for (const s of body.sites) {
      expect(s.initialStock).toMatchObject({ kind: 'assumed', reading: null, note: null });
      expect(s.initialStock!.stock.p10).toBeCloseTo(s.initialStock!.stock.p50 * 0.7);
      expect(s.initialStock!.stock.p90).toBeCloseTo(s.initialStock!.stock.p50 * 1.3);
    }
    // the same as before C2a: 4 weeks of cover, short from week 5 (see the first test)
    expect(site(body, 'site:plant').timeToSurvive!.p50).toBe(5);
  });

  it('a consented reading sets that site’s starting stock and its own bounds', async () => {
    const without = await run([]);
    const body = await run([reading('2026-11-20', 500, '2026-11-21T08:00:00Z')]);
    const plant = site(body, 'site:plant');
    expect(plant.initialStock).toMatchObject({
      kind: 'reported',
      rule: 'stock/site@1',
      reading: { asOf: '2026-11-20', ageWeeks: 1, consentRef: 'consent-demo-1', used: true },
      note: null,
    });
    const q = plant.initialStock!.stock;
    expect([q.p50, q.basis, q.confidence, q.synthetic]).toEqual([500, 'reported', 0.8, true]);
    expect(q.p10).toBeCloseTo(500 * 0.88);
    expect(q.p90).toBeCloseTo(500 * 1.12);
    expect(q.source.name).toContain('via the supply-chain platform');
    expect(plant.weeks[0]!.stock.p10).toBeGreaterThan(0);
    // 500 kg is about 8 weeks of the plant's 60 kg/week: it runs short later than assumed
    expect(plant.timeToSurvive!.p50).toBeGreaterThan(5);
    // the other gallium buyers are untouched (wafer buyers are not: they buy the plant's
    // output, which its larger stock keeps going for longer)
    const other = site(body, 'unattributed:market:DE:gallium');
    expect(other.weeks).toEqual(site(without, other.id).weeks);
    expect(site(body, 'site:radar').initialStock!.kind).toBe('assumed');
  });

  it('a reading older than 13 weeks is not used, and the run says why', async () => {
    const body = await run([reading('2026-08-20', 500, '2026-08-21T08:00:00Z')]);
    const plant = site(body, 'site:plant');
    expect(plant.initialStock).toMatchObject({
      kind: 'assumed',
      reading: { asOf: '2026-08-20', used: false },
    });
    expect(plant.initialStock!.note).toMatch(/too old/);
    expect(plant.timeToSurvive!.p50).toBe(5);
  });

  it('a reading received after the run date is not used', async () => {
    const body = await run([reading('2026-11-20', 500, '2026-11-28T08:00:00Z')]);
    expect(site(body, 'site:plant').initialStock!.kind).toBe('assumed');
  });

  it('a saved run reopens with the readings it had, even after newer ones arrive', async () => {
    stockReadings = [reading('2026-11-20', 500, '2026-11-21T08:00:00Z')];
    try {
      const { body } = await post(request);
      stockReadings.push(reading('2026-11-26', 900, '2026-12-01T08:00:00Z'));
      const assumptions = ScenarioRequest.parse(stored.get(body.id)!.assumptions);
      const asOf = new Date(assumptions.asOf!);
      const again = runScenario(await loadScenarioData(reader, assumptions, asOf), assumptions, {
        id: body.id,
        asOf,
      });
      expect(JSON.parse(JSON.stringify(again))).toEqual(stored.get(body.id)!.result);
      expect(site(again, 'site:plant').initialStock!.stock.p50).toBe(500);
    } finally {
      stockReadings = [];
    }
  });
});
