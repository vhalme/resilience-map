import { pino } from 'pino';
import { Aggregator } from './aggregator.ts';
import { httpApiClient } from './api-client.ts';
import { configFromEnv } from './config.ts';
import { buildHttp } from './http.ts';
import { startPolling } from './poller.ts';
import { createDb, migrateToLatest, ping } from './postgres/db.ts';
import { postgresStore } from './postgres/store.ts';

/**
 * Aggregator A (PROTOCOL.md, ADR 0020): owners send it one share each; after a request's
 * deadline it posts the signed sum to the API. Its variables are listed in .env.example.
 */
const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};

const log = pino({ level: env.LOG_LEVEL ?? 'info', base: { service: 'aggregator-a' } });
const config = configFromEnv(env, 'A');
const db = createDb(need('AGGREGATOR_A_DATABASE_URL'));
await migrateToLatest(db);

const aggregator = new Aggregator({ config, store: postgresStore(db), now: () => new Date(), log });
const app = buildHttp({
  aggregator,
  logger: log,
  health: () => ping(db),
});

const issuer = env.OIDC_ISSUER ?? 'http://localhost:8180/realms/resmap';
const stopPolling = startPolling({
  api: httpApiClient({
    apiUrl: env.API_URL ?? 'http://localhost:3000',
    tokenUrl: env.OIDC_TOKEN_URL ?? `${issuer}/protocol/openid-connect/token`,
    clientId: env.AGGREGATOR_A_CLIENT_ID ?? 'aggregator-a',
    clientSecret: need('AGGREGATOR_A_CLIENT_SECRET'),
  }),
  aggregator,
  log,
  intervalMs: Number(env.POLL_MS ?? 10_000),
});

await app.listen({ host: env.HOST ?? '127.0.0.1', port: Number(env.PORT ?? 3201) });
log.info(
  { party: 'A', served: config.governmentPubs.size, operator: config.list.aggregators.A.operator },
  'aggregator A ready',
);

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    stopPolling();
    void app
      .close()
      .then(() => db.destroy())
      .then(() => process.exit(0));
  });
