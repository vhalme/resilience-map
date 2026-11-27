import {
  createDb,
  latestObservation,
  coveredMonths,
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
});

app.addHook('onClose', () => db.destroy());

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}
