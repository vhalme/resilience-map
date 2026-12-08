import { combine, verify, type Request, type Result } from '@resmap/crypto';
import type { Combination, DataRequestRow } from '@resmap/db';
import type { AggregateView } from '@resmap/shared';
import {
  AggregationRequests,
  ResultAccepted,
  SignedInvitation,
  SignedRequest,
  SignedResult,
  type Quantity,
} from '@resmap/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import { ErrorResponse } from '../contracts.ts';
import type { RequestKeys } from '../requests/keys.ts';
import type { RequestStore } from '../requests/store.ts';
import { aggregations } from '../telemetry/metrics.ts';

/**
 * The aggregators' side of the API (PROTOCOL.md 7, ADR 0020 decision 1). Aggregators open
 * every connection: they collect open requests with their invitations, and post their
 * signed result after the deadline. When both results are in, the API combines them
 * (PROTOCOL.md 6). Only the aggregators' service accounts may call these routes.
 */

/**
 * Starting trust for a combined owner answer: the same as a synthetic owner's own figures
 * in the evidence layer (ingest/synthetic.py), since it is their figures, summed. No range
 * proofs back it (ADR 0005), which the range check after combining only partly makes up.
 */
export const AGGREGATE_TRUST = 0.9;

export function registerAggregationRoutes(
  app: FastifyInstance,
  deps: { store: RequestStore | null; keys: RequestKeys | null; now?: () => Date },
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const now = deps.now ?? (() => new Date());

  typed.get(
    '/api/aggregation/requests',
    { schema: { response: { 200: AggregationRequests, 503: ErrorResponse } } },
    async (_req, reply) => {
      if (!deps.store) return reply.code(503).send({ error: 'requests are not configured' });
      const open = await deps.store.openForAggregation();
      return {
        items: open.map((o) => ({
          request: SignedRequest.parse(o.request),
          invitation: SignedInvitation.parse(o.invitation),
          received: o.received,
        })),
      };
    },
  );

  typed.post(
    '/api/aggregation/results',
    {
      schema: {
        body: SignedResult,
        response: {
          202: ResultAccepted,
          409: ErrorResponse,
          422: ErrorResponse,
          503: ErrorResponse,
        },
      },
    },
    async (req, reply) => {
      if (!deps.store || !deps.keys)
        return reply.code(503).send({ error: 'aggregation is not configured' });
      const keys = deps.keys;
      const result = req.body;
      // Only the listed aggregator for this party can have signed it (ADR 0020 decision 6)
      if (!verify('result', { ...result }, keys.resultPubs[result.party]))
        return reply
          .code(422)
          .send({ error: `not signed by the listed aggregator ${result.party}` });

      const outcome = await deps.store.recordResult(
        {
          requestId: result.request_id,
          party: result.party,
          result,
          userId: req.principal!.userId,
          count: result.count,
        },
        {
          admit: (request) =>
            now().getTime() < Date.parse((request as Request).deadline)
              ? 'the deadline has not passed: a result now would leave out later answers'
              : null,
          decide: (results, request) =>
            decide(request as Request, results as Record<'A' | 'B', Result>, keys),
        },
      );
      switch (outcome.kind) {
        case 'unknown_request':
          return reply.code(422).send({ error: 'no such request' });
        case 'refused':
          return reply.code(422).send({ error: outcome.reason });
        case 'duplicate':
          return reply
            .code(409)
            .send({ error: `a result from ${result.party} is already recorded` });
        case 'waiting':
          return reply.code(202).send({ status: 'waiting' });
        case 'combined':
          aggregations.add(1, { status: outcome.aggregate.status });
          return reply.code(202).send({ status: 'combined' });
      }
    },
  );
}

/** PROTOCOL.md 6, through the same `combine` the test vectors check. */
function decide(
  request: Request,
  results: Record<'A' | 'B', Result>,
  keys: RequestKeys,
): Combination {
  const c = combine({ request, results, resultPubs: keys.resultPubs });
  switch (c.status) {
    case 'ok':
      return { status: 'ok', value: c.value, count: String(c.count), reason: null };
    case 'suppressed':
      return {
        status: 'suppressed',
        value: null,
        count: String(c.count),
        reason: `fewer than k = ${request.k_min} answered`,
      };
    default:
      return { status: c.status, value: null, count: null, reason: c.reason };
  }
}

/**
 * How an analyst sees a combination: the total as a Quantity with its provenance (ADR
 * 0009), or why there is none. Never a party's sum, never an individual answer.
 */
export function aggregateView(row: DataRequestRow): z.infer<typeof AggregateView> | null {
  const a = row.aggregate;
  if (!a) return null;
  const request = SignedRequest.parse(row.request);
  const combinedAt = a.combined_at.toISOString();
  let value: Quantity | null = null;
  if (a.status === 'ok' && a.value !== null) {
    const v = Number(a.value);
    value = {
      p10: v,
      p50: v,
      p90: v,
      unit: request.unit,
      confidence: AGGREGATE_TRUST,
      basis: 'reported',
      // Every owner in the PoC is synthetic (SPEC C4), so every aggregate is too
      synthetic: true,
      source: {
        id: `request:${request.request_id}`,
        name: `Owner answers to “${request.question}” (${a.count} organisations, synthetic)`,
      },
      period: {
        start: request.issued_at.slice(0, 10),
        end: request.deadline.slice(0, 10),
        fromSource: true,
      },
      receivedAt: combinedAt,
    };
  }
  return {
    status: a.status,
    value,
    exact: a.value,
    count: a.count,
    reason: a.reason,
    combined_at: combinedAt,
  };
}
