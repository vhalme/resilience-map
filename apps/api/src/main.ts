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
  latestSiteStock,
  latestForMonth,
  materialLinks,
  neighbourhood,
  observationsOf,
  startNodes,
  listAlerts,
  latestTradeObservations,
  parseTradeEdge,
  requireEnv,
  insertLogin,
  takeLogin,
  insertSession,
  getSession,
  updateSessionTokens,
  deleteSession,
  auditHeads,
  latestReceivedPerSource,
  latestPlatformReading,
  targetGroupOwners,
  insertDataRequest,
  getDataRequest,
  listDataRequests,
  openAggregationRequests,
  ownerRequests,
  recordAggregationResult,
} from '@resmap/db';
import { buildApp } from './app.ts';
import { startAnchoring } from './audit/anchors.ts';
import { requestKeysFromEnv } from './requests/keys.ts';
import { anchored, observeDataFreshness, observePlatformFreshness } from './telemetry/metrics.ts';
import { keycloakOidc } from './auth/oidc.ts';
import { createTokenVerifier, remoteKeys } from './auth/tokens.ts';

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

// Identity (ADR 0016). OIDC_DISCOVERY_URL is the address the API itself uses to reach
// Keycloak when that differs from the public issuer (Compose: http://keycloak:8080/...).
const issuer = requireEnv('OIDC_ISSUER');
const oidc = keycloakOidc({
  issuer,
  ...(process.env.OIDC_DISCOVERY_URL ? { discoveryUrl: process.env.OIDC_DISCOVERY_URL } : {}),
  clientId: requireEnv('OIDC_CLIENT_ID'),
  clientSecret: requireEnv('OIDC_CLIENT_SECRET'),
});
const auth = {
  oidc,
  verifier: createTokenVerifier({
    issuer,
    audience: process.env.OIDC_AUDIENCE ?? 'resmap-api',
    keys: remoteKeys(() => oidc.jwksUri()),
  }),
  store: {
    insertLogin: (l: Parameters<typeof insertLogin>[1]) => insertLogin(db, l),
    takeLogin: (h: string) => takeLogin(db, h),
    insertSession: (s: Parameters<typeof insertSession>[1]) => insertSession(db, s),
    getSession: (h: string) => getSession(db, h),
    updateSessionTokens: (h: string, t: Parameters<typeof updateSessionTokens>[2]) =>
      updateSessionTokens(db, h, t),
    deleteSession: (h: string) => deleteSession(db, h),
  },
  webOrigin: requireEnv('WEB_ORIGIN'),
};

const app = buildApp(
  {
    latest: (kind, id, field, asOf) => latestObservation(db, kind, id, field, asOf),
    sourceName: (id) => sourceNames(id),
    tradeFlows: (q) => latestTradeObservations(db, q),
    parseTradeEdge,
    coveredMonths: (q) => coveredMonths(db, q),
    neighbourhood: (start, steps) => neighbourhood(db, start, steps),
    latestForMonth: (q) => latestForMonth(db, q),
    observationsOf: (q) => observationsOf(db, q),
    startNodes: (country) => startNodes(db, country),
    alerts: () => listAlerts(db),
    materialLinks: () => materialLinks(db),
    countryGraph: (country) => countryGraph(db, country),
    latestCoveredMonths: (q) => latestCoveredMonths(db, q),
    latestForMonths: (q) => latestForMonths(db, q),
    latestNodeValues: (q) => latestNodeValues(db, q),
    latestSiteStock: (q) => latestSiteStock(db, q),
    insertScenarioRun: (run) => insertScenarioRun(db, run),
    getScenarioRun: (id, actor) => getScenarioRun(db, id, actor),
  },
  auth,
  {
    store: {
      targetGroupOwners: (group) => targetGroupOwners(db, group),
      insert: (r) => insertDataRequest(db, r),
      get: (id, tenant) => getDataRequest(db, id, tenant),
      list: (tenant) => listDataRequests(db, tenant),
      openForAggregation: () => openAggregationRequests(db),
      forOwner: (organisation) => ownerRequests(db, organisation),
      recordResult: (r, rules) => recordAggregationResult(db, r, rules),
    },
    // Without keys (not generated yet) request routes answer 503; everything else works.
    keys: requestKeysFromEnv(process.env),
  },
);

// Audit anchors to the log stream (ADR 0018); default every 5 minutes.
const stopAnchoring = startAnchoring({
  heads: () => auditHeads(db),
  log: app.log,
  intervalMs: Number(process.env.AUDIT_ANCHOR_MS ?? 300_000),
  onAnchored: anchored,
});

// The data's own clock: newest received date per source (ingest staleness alert)
observeDataFreshness(() => latestReceivedPerSource(db));
observePlatformFreshness(() => latestPlatformReading(db));

app.addHook('onClose', async () => {
  stopAnchoring();
  await db.destroy();
});

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}
