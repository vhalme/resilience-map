import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Aggregator } from './aggregator.ts';
import { SubmissionSchema } from './messages.ts';

/**
 * What owners call (PROTOCOL.md 7). No login: an owner proves who it is with its
 * certificate from B and its signature on the submission (PROTOCOL.md 5.4). A submission
 * is a few kilobytes, so bodies are capped well below Fastify's default.
 */
export function buildHttp(p: {
  aggregator: Aggregator;
  logger?: FastifyBaseLogger;
  health?: () => Promise<void>;
}): FastifyInstance {
  // Fastify's request logs carry method, URL and status, never a body
  const app = Fastify({
    ...(p.logger ? { loggerInstance: p.logger } : { logger: false }),
    bodyLimit: 32 * 1024,
  });

  app.post('/v1/submissions', async (req, reply) => {
    const parsed = SubmissionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ code: 'malformed' });
    const out = await p.aggregator.submit(parsed.data);
    if (!out.ok) {
      req.log.info({ request_id: parsed.data.request_id, code: out.code }, 'submission rejected');
      return reply.code(422).send({ code: out.code });
    }
    return reply.code(200).send(out.receipt);
  });

  app.get('/v1/health', async (_req, reply) => {
    try {
      await p.health?.();
      return { status: 'ok', party: p.aggregator.party };
    } catch {
      return reply.code(503).send({ status: 'unavailable', party: p.aggregator.party });
    }
  });

  return app;
}
