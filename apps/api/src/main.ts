import { createDb, latestObservation, requireEnv } from '@resmap/db';
import { buildApp } from './app.ts';

const db = createDb(requireEnv('DATABASE_URL'));

const app = buildApp({
  latest: (kind, id, field, asOf) => latestObservation(db, kind, id, field, asOf),
  sourceName: async (id) =>
    (await db.selectFrom('source').select('name').where('id', '=', id).executeTakeFirst())?.name,
});

app.addHook('onClose', () => db.destroy());

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}
