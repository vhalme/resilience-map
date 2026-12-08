import { FIXTURE_SUBJECT } from '@resmap/db';
import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import {
  DemoValueQuery,
  DemoValueResponse,
  ErrorResponse,
  HealthResponse,
  routes,
} from './contracts.ts';
import { registerAuth, type AuthDeps } from './auth/plugin.ts';
import { toQuantity } from './quantity.ts';
import { requestDuration } from './telemetry/metrics.ts';
import { redactUrl } from './telemetry/redact.ts';
import type { ObservationReader } from './reader.ts';
import { registerMarketRoutes } from './routes/markets.ts';
import { registerNetworkRoutes } from './routes/network.ts';
import { registerScenarioRoutes } from './routes/scenarios.ts';
import { registerRequestRoutes } from './routes/requests.ts';
import { registerAggregationRoutes } from './routes/aggregation.ts';
import { registerOwnerRoutes } from './routes/owner.ts';
import { registerAlertRoutes } from './routes/alerts.ts';
import type { RequestKeys } from './requests/keys.ts';
import type { RequestStore } from './requests/store.ts';

export type { ObservationReader } from './reader.ts';

export function buildApp(
  reader: ObservationReader,
  auth: AuthDeps,
  requests: { store: RequestStore | null; keys: RequestKeys | null; now?: () => Date } = {
    store: null,
    keys: null,
  },
): FastifyInstance {
  const app = Fastify({
    logger:
      process.env.NODE_ENV === 'test'
        ? false
        : {
            // Never log the login callback's code and state (ADR 0019, 2)
            serializers: {
              req: (req: { method: string; url: string }) => ({
                method: req.method,
                url: redactUrl(req.url),
              }),
            },
          },
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook('onRoute', enforceContract);
  registerAuth(app, auth);
  app.addHook('onResponse', (req, reply, done) => {
    requestDuration.record(reply.elapsedTime / 1000, {
      'http.route': req.routeOptions.url ?? 'unmatched',
      'http.request.method': req.method,
      'http.response.status_code': reply.statusCode,
    });
    done();
  });

  app.get('/api/health', { schema: { response: { 200: HealthResponse } } }, () => ({
    status: 'ok' as const,
  }));

  app.get(
    '/api/demo/value',
    {
      schema: {
        querystring: DemoValueQuery,
        response: { 200: DemoValueResponse, 404: ErrorResponse },
      },
    },
    async (req, reply) => {
      const asOf = req.query.asOf ? new Date(req.query.asOf) : new Date();
      const o = await reader.latest(FIXTURE_SUBJECT.kind, FIXTURE_SUBJECT.id, 'volume', asOf);
      if (!o) return reply.code(404).send({ error: 'no observation known at that date' });
      const sourceName = (await reader.sourceName(o.source_id)) ?? o.source_id;
      return {
        label: 'Gallium flow, China to Germany (demo)',
        subject: { kind: o.subject_kind, id: o.subject_id },
        value: toQuantity(o, sourceName),
      };
    },
  );

  registerMarketRoutes(app, reader);
  registerNetworkRoutes(app, reader);
  registerScenarioRoutes(app, reader);
  registerRequestRoutes(app, requests);
  registerAggregationRoutes(app, requests);
  registerOwnerRoutes(app, requests.store);
  registerAlertRoutes(app, reader);

  return app;
}

/**
 * Every route must be listed in `contracts.ts` and use exactly the response schemas listed
 * there, so the architecture test (no bare numbers) sees everything clients can receive.
 * A route without a contract stops the app at startup.
 */
function enforceContract(route: RouteOptions): void {
  if (route.method === 'HEAD') return; // Fastify adds HEAD for every GET
  const contract = routes.find((r) => r.method === route.method && r.url === route.url);
  if (!contract) throw new Error(`route ${String(route.method)} ${route.url} has no contract`);
  const served = (route.schema?.response ?? {}) as Record<string, unknown>;
  const declared = contract.response as Record<string, unknown>;
  const same =
    Object.keys(served).length === Object.keys(declared).length &&
    Object.entries(declared).every(([status, schema]) => served[status] === schema);
  if (!same) throw new Error(`route ${route.url} serves schemas other than its contract`);
}
