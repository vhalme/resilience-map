import { pino } from 'pino';
import { Aggregator } from './aggregator.ts';
import { httpApiClient } from './api-client.ts';
import { configFromEnv } from './config.ts';
import { partyFromEnv } from './env.ts';
import { buildHttp } from './http.ts';
import { startPolling } from './poller.ts';
import { createDb, migrateToLatest, ping } from './postgres/db.ts';
import { postgresStore } from './postgres/store.ts';

/**
 * Aggregator A or B (PROTOCOL.md, ADRs 0020 and 0021): the same service under two operators.
 * Owners send each one share; after a request's deadline it posts the signed sum to the
 * API; B also certifies owners. Its variables are listed in .env.example.
 */
const env = process.env;
const { party, need } = partyFromEnv(env);
const lower = party.toLowerCase();

const log = pino({ level: env.LOG_LEVEL ?? 'info', base: { service: `aggregator-${lower}` } });
const config = configFromEnv(env, party);
const db = createDb(need(`AGGREGATOR_${party}_DATABASE_URL`));
await migrateToLatest(db);

const aggregator = new Aggregator({ config, store: postgresStore(db), now: () => new Date(), log });
const app = buildHttp({
  aggregator,
  logger: log,
  health: () => ping(db),
  // Enrolment attempts per address per 15 minutes; raised only by the full-stack test
  enrolmentLimit: { max: Number(env.ENROLMENT_RATE_MAX ?? 10), windowMs: 15 * 60_000 },
});

const issuer = env.OIDC_ISSUER ?? 'http://localhost:8180/realms/resmap';
const stopPolling = startPolling({
  api: httpApiClient({
    apiUrl: env.API_URL ?? 'http://localhost:3000',
    tokenUrl: env.OIDC_TOKEN_URL ?? `${issuer}/protocol/openid-connect/token`,
    clientId: env[`AGGREGATOR_${party}_CLIENT_ID`] ?? `aggregator-${lower}`,
    clientSecret: need(`AGGREGATOR_${party}_CLIENT_SECRET`),
  }),
  aggregator,
  log,
  intervalMs: Number(env.POLL_MS ?? 10_000),
});

const port = Number(env.PORT ?? (party === 'A' ? 3201 : 3202));
await app.listen({ host: env.HOST ?? '127.0.0.1', port });
log.info(
  {
    party,
    served: config.governmentPubs.size,
    certifies: aggregator.certifies,
    operator: config.list.aggregators[party].operator,
  },
  `aggregator ${party} ready`,
);

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    stopPolling();
    void app
      .close()
      .then(() => db.destroy())
      .then(() => process.exit(0));
  });
