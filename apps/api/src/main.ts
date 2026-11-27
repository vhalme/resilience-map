import {
  createDb,
  latestObservation,
  countryGraph,
  coveredMonths,
  getScenarioRun,
  insertScenarioRun,
  latestCoveredMonths,
  latestForMonths,
  latestNodeValues,
  latestForMonth,
  materialLinks,
  neighbourhood,
  observationsOf,
  startNodes,
  latestTradeObservations,
  parseTradeEdge,
  requireEnv,
} from '@resmap/db';
import { buildApp } from './app.ts';

const db = createDb(requireEnv('DATABASE_URL'));

// Sources are few and rarely change; cache their names per process.
const names = new Map<string, string | undefined>();
async function sourceNames(id: string): Promise<string | undefined> {
  if (!names.has(id)) {
    const row = await db
      .selectFrom('source')
      .select('name')
      .where('id', '=', id)
      .executeTakeFirst();
    names.set(id, row?.name);
  }
  return names.get(id);
}

const app = buildApp({
  latest: (kind, id, field, asOf) => latestObservation(db, kind, id, field, asOf),
  sourceName: (id) => sourceNames(id),
  tradeFlows: (q) => latestTradeObservations(db, q),
  parseTradeEdge,
  coveredMonths: (q) => coveredMonths(db, q),
  neighbourhood: (start, steps) => neighbourhood(db, start, steps),
  latestForMonth: (q) => latestForMonth(db, q),
  observationsOf: (q) => observationsOf(db, q),
  startNodes: (country) => startNodes(db, country),
  materialLinks: () => materialLinks(db),
  countryGraph: (country) => countryGraph(db, country),
  latestCoveredMonths: (q) => latestCoveredMonths(db, q),
  latestForMonths: (q) => latestForMonths(db, q),
  latestNodeValues: (q) => latestNodeValues(db, q),
  insertScenarioRun: (run) => insertScenarioRun(db, run),
  getScenarioRun: (id) => getScenarioRun(db, id),
});

app.addHook('onClose', () => db.destroy());

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}
