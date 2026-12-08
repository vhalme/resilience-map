import { parseTradeEdge } from '@resmap/db';
import { findBareNumbers } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type ObservationReader } from '../src/app.ts';
import { testAuth } from './support/auth.ts';
import { routes } from '../src/contracts.ts';

// Architecture checks for the API (ARCHITECTURE.md "Checks").

const noData: ObservationReader = {
  latest: () => Promise.resolve(undefined),
  sourceName: () => Promise.resolve(undefined),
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

const responses = routes.flatMap((r) =>
  Object.entries(r.response).map(([status, schema]) => ({
    route: `${r.method} ${r.url} → ${status}`,
    schema: schema as z.ZodType,
  })),
);

describe('API contracts', () => {
  it.each(responses)('no bare numbers in $route', ({ schema }) => {
    expect(findBareNumbers(schema)).toEqual([]);
  });

  it('every contract is served', async () => {
    const app = buildApp(noData, testAuth().deps);
    await app.ready();
    for (const r of routes) expect(app.hasRoute({ method: r.method, url: r.url })).toBe(true);
  });

  it('a route without a contract stops the app', async () => {
    // Same guard as buildApp, applied to a route that isn't in contracts.ts
    const app = buildApp(noData, testAuth().deps);
    expect(() => app.get('/api/undeclared', () => ({ n: 1 }))).toThrow(/has no contract/);
    await app.close();
  });
});

/** Every property name anywhere in a schema (through its JSON Schema form). */
function propertyNames(schema: z.ZodType): Set<string> {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    if (o.properties && typeof o.properties === 'object')
      for (const k of Object.keys(o.properties)) names.add(k);
    Object.values(o).forEach(walk);
  };
  walk(z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }));
  return names;
}

describe('no route returns an individual answer (SPEC C4)', () => {
  // An answer exists only as shares inside the aggregators. No response may carry a share,
  // a ciphertext or a submission; and only the aggregators' own routes may carry who was
  // invited or a party's sum (which is uniformly random on its own, but still theirs).
  // ("share" alone is not banned: the market routes use it for market share.)
  const NEVER = ['enc', 'ct', 'submission', 'submissions', 'submission_id', 'receipt'];
  const AGGREGATORS_ONLY = ['owner_ids', 'owner_id', 'sum', 'owners_mac', 'invitation'];
  const forAggregators = (url: string) =>
    routes.find((r) => r.url === url)?.access.toString() === 'aggregator';

  it.each(
    routes.flatMap((r) =>
      Object.entries(r.response).map(([status, schema]) => ({
        route: `${r.method} ${r.url} → ${status}`,
        url: r.url,
        schema: schema as z.ZodType,
      })),
    ),
  )('$route', ({ url, schema }) => {
    const names = propertyNames(schema);
    const banned = forAggregators(url) ? NEVER : [...NEVER, ...AGGREGATORS_ONLY];
    expect(banned.filter((n) => names.has(n))).toEqual([]);
  });

  it('the check sees through nesting', () => {
    const nested = z.object({ a: z.array(z.object({ b: z.object({ ct: z.string() }) })) });
    expect(propertyNames(nested).has('ct')).toBe(true);
  });
});
