import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { ApiError, type Api } from '../src/api.ts';
import { registerTools } from '../src/tools.ts';

// SPEC C7: the agent's tools, through a real MCP client and server, against a stand-in
// API: exactly the read-only set, each result a Quantity with provenance, errors as
// results the model can read.

const q = (p50: number, unit: string, extra: Partial<Quantity> = {}): Quantity => ({
  p10: p50,
  p50,
  p90: p50,
  unit,
  confidence: 0.95,
  basis: 'reported',
  synthetic: false,
  source: { id: 'eurostat-comext', name: 'Eurostat Comext' },
  period: { start: '2026-09-01', end: '2026-09-30', fromSource: true },
  receivedAt: '2026-11-13T00:00:00.000Z',
  ...extra,
});

const scenario = {
  id: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  asOf: '2026-12-08T00:00:00.000Z',
  engineVersion: 'scenario-engine@2',
  start: '2026-12-08',
  baselineMonths: ['2025-10', '2026-09'],
  assumptions: {
    country: 'DE',
    material: 'gallium',
    shock: { origin: 'CN', remaining: 0, fromWeek: 0, weeks: null },
    rule: 'pro_rata',
    horizon: 3,
    stockWeeks: {},
    reexports: 'adjust',
    substitutes: true,
    qualificationWeeks: {},
  },
  inflows: [
    {
      id: 'cn',
      origin: 'CN',
      market: 'market:DE:gallium',
      weekly: q(149, 'kg/week'),
      shocked: true,
      originShare: q(1, 'share'),
      shareMethod: 'direct',
    },
  ],
  markets: [],
  sites: [
    {
      id: 'site:demo-ww-a',
      name: 'Demo Wafer Works, plant A',
      kind: 'site',
      market: 'market:DE:gallium',
      sector: 'Semiconductors',
      priority: false,
      synthetic: true,
      demand: q(60, 'kg/week', { synthetic: true, basis: 'inferred' }),
      timeToSurvive: q(13, 'weeks', { p10: 10, p90: 15, synthetic: true, basis: 'inferred' }),
      timeToRecover: null,
      qualifiedFromWeek: 8,
      weeks: [],
    },
  ],
  substitutes: [],
  gaps: [
    {
      material: 'gallium',
      weeks: [0, 1, 2].map((week) => ({ week, short: q([0, 81, 40][week]!, 'kg/week') })),
      weeksWithout: [0, 1, 2].map((week) => ({ week, short: q([0, 212, 212][week]!, 'kg/week') })),
    },
  ],
};

function stubApi(overrides: Partial<Api> = {}): Api {
  return {
    imports: (market, material, month) =>
      Promise.resolve({
        market,
        material,
        month,
        measure: 'volume',
        total: q(2400, 'kg'),
        byOrigin: [
          { origin: 'RU', value: q(1320, 'kg'), share: q(0.55, 'share') },
          { origin: 'TW', value: q(770, 'kg'), share: q(0.32, 'share') },
        ],
        top: { origin: 'RU', share: q(0.55, 'share') },
        hhi: q(0.42, 'index'),
      }),
    latestMonth: () => Promise.resolve('2026-09'),
    runScenario: () => Promise.resolve(scenario as never),
    scenario: () => Promise.resolve(scenario as never),
    requests: () => Promise.resolve({ requests: [] }),
    request: () => Promise.reject(new ApiError(404, 'no such request')),
    ...overrides,
  };
}

async function connect(api: Api) {
  const server = new McpServer({ name: 'test', version: '0' });
  registerTools(server, api);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe('the MCP tools', () => {
  it('are exactly the four read-only tools of SPEC C7', async () => {
    const tools = (await (await connect(stubApi())).listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual([
      'import_exposure',
      'request_aggregate',
      'run_shock_scenario',
      'scenario_result',
    ]);
    // Only running a scenario has an effect (a stored, audited run): it says so
    for (const t of tools)
      expect(t.annotations?.readOnlyHint, t.name).toBe(t.name !== 'run_shock_scenario');
  });

  it('import_exposure: the latest month by default, numbers as Quantities', async () => {
    const r = await (
      await connect(stubApi())
    ).callTool({
      name: 'import_exposure',
      arguments: { market: 'EU' },
    });
    const out = r.structuredContent as { month: string; top: { origin: string; share: Quantity } };
    expect(out.month).toBe('2026-09');
    expect(out.top.origin).toBe('RU');
    expect(out.top.share.source.name).toBe('Eurostat Comext');
  });

  it('run_shock_scenario: a summary that keeps the headline figures and their ranges', async () => {
    let sent: unknown;
    const r = await (
      await connect(
        stubApi({ runScenario: (b) => ((sent = b), Promise.resolve(scenario as never)) }),
      )
    ).callTool({ name: 'run_shock_scenario', arguments: { origin: 'CN' } });
    expect(sent).toMatchObject({ shock: { origin: 'CN', remaining: 0 }, country: 'DE' });
    const out = r.structuredContent as {
      run_id: string;
      sites: { time_to_survive: Quantity }[];
      gaps: { peak_week: number; peak_short: Quantity; peak_short_without_substitutes: Quantity }[];
    };
    expect(out.run_id).toBe(scenario.id);
    // The agent can tell a 12-month average from one month's imports (ADR 0010)
    expect(
      (r.structuredContent as { assumptions: { baseline_months: string[] } }).assumptions,
    ).toMatchObject({ baseline_months: ['2025-10', '2026-09'] });
    expect(out.sites[0]!.time_to_survive).toMatchObject({
      p10: 10,
      p50: 13,
      p90: 15,
      synthetic: true,
    });
    expect(out.gaps[0]).toMatchObject({
      peak_week: 1,
      peak_short: { p50: 81 },
      peak_short_without_substitutes: { p50: 212 },
    });
  });

  it('a gap with no shortfall at all has no peak week, rather than "week 0"', async () => {
    const closed = {
      ...scenario,
      gaps: [
        {
          ...scenario.gaps[0]!,
          weeks: scenario.gaps[0]!.weeks.map((w) => ({ ...w, short: q(0, 'kg/week') })),
        },
      ],
    };
    const r = await (
      await connect(stubApi({ runScenario: () => Promise.resolve(closed as never) }))
    ).callTool({ name: 'run_shock_scenario', arguments: { origin: 'CN' } });
    const gap = (r.structuredContent as { gaps: { peak_week: number | null }[] }).gaps[0]!;
    expect(gap.peak_week).toBeNull();
  });

  it('an API error comes back as a readable tool error', async () => {
    const r = await (
      await connect(stubApi())
    ).callTool({
      name: 'request_aggregate',
      arguments: { request_id: '00000000-0000-4000-8000-000000000000' },
    });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('API 404: no such request');
  });
});
