import { randomUUID } from 'node:crypto';
import { b64url, signInvitation, signRequest } from '@resmap/crypto';
import type { DataRequestRow } from '@resmap/db';
import {
  CreateDataRequest,
  DataRequestList,
  DataRequestParams,
  DataRequestResponse,
  KeyDirectory,
  SignedRequest,
} from '@resmap/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ErrorResponse } from '../contracts.ts';
import type { RequestKeys } from '../requests/keys.ts';
import type { RequestStore } from '../requests/store.ts';
import { aggregateView } from './aggregation.ts';

const HOUR = 3_600_000;
/**
 * Shortest time owners get to answer. An hour in any real deployment; only the full-stack
 * test (compose.e2e.yaml) shortens it, to run a request from start to total in minutes.
 */
const MIN_LEAD_MS = Number(process.env.REQUEST_MIN_LEAD_SECONDS ?? 3600) * 1000;
const MAX_DAYS = 90;

/**
 * Data requests (SPEC C4, PROTOCOL.md 4). An analyst asks; the API signs the request with
 * the analyst's tenant key and the invitation for the aggregators, stores both and audits
 * it. The organisations invited are never returned, only how many there are.
 */
export function registerRequestRoutes(
  app: FastifyInstance,
  deps: { store: RequestStore | null; keys: RequestKeys | null; now?: () => Date },
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const now = deps.now ?? (() => new Date());
  const view = (row: DataRequestRow, invited: number) => ({
    request: SignedRequest.parse(row.request),
    invited: String(invited),
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    aggregate: aggregateView(row),
  });
  const invitedCount = (row: DataRequestRow) =>
    ((row.invitation as { owner_ids?: unknown[] }).owner_ids ?? []).length;

  typed.post(
    '/api/requests',
    {
      schema: {
        body: CreateDataRequest,
        response: {
          201: DataRequestResponse,
          403: ErrorResponse,
          422: ErrorResponse,
          503: ErrorResponse,
        },
      },
    },
    async (req, reply) => {
      const tenant = req.principal?.tenant;
      if (!tenant) return reply.code(403).send({ error: 'your account has no tenant' });
      const signer = deps.keys?.tenants.get(tenant);
      if (!deps.store || !deps.keys || !signer)
        return reply
          .code(503)
          .send({ error: 'no signing key is configured for your organisation' });

      const b = req.body;
      const deadline = new Date(b.deadline);
      const t = now();
      if (
        deadline.getTime() < t.getTime() + MIN_LEAD_MS ||
        deadline.getTime() > t.getTime() + MAX_DAYS * 24 * HOUR
      )
        return reply.code(422).send({
          error: `the deadline must be between ${MIN_LEAD_MS / 60_000} minutes and ${MAX_DAYS} days ahead`,
        });

      const owners = await deps.store.targetGroupOwners(b.target_group);
      if (owners.length < Number(b.k_min))
        // Asking fewer organisations than k can never release an answer; it would only
        // collect confidential data for nothing.
        return reply.code(422).send({
          error: `only ${owners.length} organisation(s) in ${b.target_group}: fewer than k = ${b.k_min}, so no answer could ever be released`,
        });

      let request, invitation;
      try {
        request = signRequest(
          {
            request_id: randomUUID(),
            question: b.question,
            field: b.field,
            unit: b.unit,
            scale: b.scale,
            max_value: b.max_value,
            k_min: b.k_min,
            legal_basis: b.legal_basis,
            target_group: b.target_group,
            issued_at: t.toISOString(),
            deadline: deadline.toISOString(),
            issuer: { organisation: signer.organisation, kid: signer.key.kid },
            aggregators: deps.keys.aggregators,
          },
          signer.key,
        );
        invitation = signInvitation(request.request_id, owners, signer.key);
      } catch (e) {
        return reply
          .code(422)
          .send({ error: e instanceof Error ? e.message : 'cannot sign this request' });
      }
      await deps.store.insert({
        id: request.request_id,
        tenant,
        createdBy: req.principal!.userId,
        request,
        invitation,
        audit: {
          requestId: request.request_id,
          question: b.question,
          field: b.field,
          targetGroup: b.target_group,
          kMin: b.k_min,
          legalBasis: b.legal_basis,
          deadline: request.deadline,
          invited: String(owners.length),
        },
      });
      return reply.code(201).send({
        request: SignedRequest.parse(request),
        invited: String(owners.length),
        created_by: req.principal!.userId,
        created_at: t.toISOString(),
        aggregate: null,
      });
    },
  );

  typed.get(
    '/api/requests',
    { schema: { response: { 200: DataRequestList, 403: ErrorResponse, 503: ErrorResponse } } },
    async (req, reply) => {
      const tenant = req.principal?.tenant;
      if (!tenant) return reply.code(403).send({ error: 'your account has no tenant' });
      if (!deps.store) return reply.code(503).send({ error: 'requests are not configured' });
      const rows = await deps.store.list(tenant);
      return { requests: rows.map((r) => view(r, invitedCount(r))) };
    },
  );

  typed.get(
    '/api/requests/:id',
    {
      schema: {
        params: DataRequestParams,
        response: {
          200: DataRequestResponse,
          403: ErrorResponse,
          404: ErrorResponse,
          503: ErrorResponse,
        },
      },
    },
    async (req, reply) => {
      const tenant = req.principal?.tenant;
      if (!tenant) return reply.code(403).send({ error: 'your account has no tenant' });
      if (!deps.store) return reply.code(503).send({ error: 'requests are not configured' });
      const row = await deps.store.get(req.params.id, tenant);
      if (!row) return reply.code(404).send({ error: 'no such request' });
      return view(row, invitedCount(row));
    },
  );

  // Public: owners and aggregators pin these keys (PROTOCOL.md 3)
  typed.get(
    '/api/keys',
    { schema: { response: { 200: KeyDirectory, 503: ErrorResponse } } },
    async (_req, reply) => {
      if (!deps.keys) return reply.code(503).send({ error: 'keys are not configured' });
      return {
        tenants: [...deps.keys.tenants].map(([tenant, t]) => ({
          tenant,
          organisation: t.organisation,
          kid: t.key.kid,
          public: b64url(t.key.public),
        })),
        aggregators: deps.keys.aggregators,
      };
    },
  );
}
