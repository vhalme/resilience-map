import { parseTradeEdge } from '@resmap/db';
import { findBareNumbers } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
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
  materialLinks: () => Promise.resolve([]),
  countryGraph: () => Promise.resolve({ nodes: [], edges: [], foreign: [] }),
  latestCoveredMonths: () => Promise.resolve([]),
  latestNodeValues: () => Promise.resolve([]),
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
