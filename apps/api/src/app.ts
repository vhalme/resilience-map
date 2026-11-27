import type { Observation } from '@resmap/db';
import { FIXTURE_SUBJECT } from '@resmap/db';
import type { Quantity } from '@resmap/shared';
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

/** What the routes need from storage; the real one wraps @resmap/db, tests use a fake. */
export interface ObservationReader {
  latest(
    subjectKind: Observation['subject_kind'],
    subjectId: string,
    field: string,
    asOf: Date,
  ): Promise<Observation | undefined>;
  sourceName(sourceId: string): Promise<string | undefined>;
}

export function buildApp(reader: ObservationReader): FastifyInstance {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook('onRoute', enforceContract);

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

/**
 * Phase 0 shortcut: a raw observation shown as a Quantity. Its source trust stands in for
 * confidence until C9 derives values through versioned rules.
 */
export function toQuantity(o: Observation, sourceName: string): Quantity {
  return {
    p10: o.p10,
    p50: o.p50,
    p90: o.p90,
    unit: o.unit,
    confidence: o.trust,
    basis: o.basis,
    synthetic: o.synthetic,
    source: { id: o.source_id, name: sourceName },
    period: { start: o.period_start, end: o.period_end, fromSource: o.period_from_source },
    receivedAt: o.received_at.toISOString(),
  };
}
