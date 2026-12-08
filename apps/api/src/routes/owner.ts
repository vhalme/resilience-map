import { OwnerInbox, SignedRequest } from '@resmap/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ErrorResponse } from '../contracts.ts';
import type { RequestStore } from '../requests/store.ts';

/**
 * The owner client's inbox (SPEC C8, ADR 0022 decision 1). The API is only the mailbox:
 * it returns the signed requests inviting the caller's organisation, never the invitation,
 * and the client checks each request against the keys it pins (PROTOCOL.md 5.1). Answers
 * never come here; they go straight to the aggregators.
 */
export function registerOwnerRoutes(app: FastifyInstance, store: RequestStore | null): void {
  app
    .withTypeProvider<ZodTypeProvider>()
    .get(
      '/api/owner/requests',
      { schema: { response: { 200: OwnerInbox, 403: ErrorResponse, 503: ErrorResponse } } },
      async (req, reply) => {
        const organisation = req.principal?.organisation;
        if (!organisation)
          return reply.code(403).send({ error: 'your account belongs to no organisation' });
        if (!store) return reply.code(503).send({ error: 'requests are not configured' });
        const rows = await store.forOwner(organisation);
        return {
          organisation,
          items: rows.map((r) => ({ request: SignedRequest.parse(r.request) })),
        };
      },
    );
}
