import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Aggregator } from './aggregator.ts';
import { EnrolmentSchema, SubmissionSchema } from './messages.ts';

/**
 * What owners call (PROTOCOL.md 7). No login: an owner proves who it is with its
 * certificate from B and its signature on the submission (PROTOCOL.md 5.4), or, to get that
 * certificate, with a one-time code from B's operator (5.3). A message is a few kilobytes,
 * so bodies are capped well below Fastify's default.
 */
export function buildHttp(p: {
  aggregator: Aggregator;
  logger?: FastifyBaseLogger;
  health?: () => Promise<void>;
  /** Enrolment attempts per client address per window (B only) */
  enrolmentLimit?: { max: number; windowMs: number };
  now?: () => number;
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

  if (p.aggregator.certifies) {
    const allow = fixedWindow(p.enrolmentLimit ?? { max: 10, windowMs: 15 * 60_000 }, p.now);
    app.post('/v1/enrolments', async (req, reply) => {
      // Codes carry 160 random bits; the limit is against noise and probing owner ids
      if (!allow(req.ip)) return reply.code(429).send({ code: 'too_many_attempts' });
      const parsed = EnrolmentSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(422).send({ code: 'enrolment_refused' });
      const out = await p.aggregator.enrol(parsed.data);
      return out.ok
        ? reply.code(200).send(out.certificate)
        : reply.code(422).send({ code: out.code });
    });
  }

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

/** At most `max` calls per key per window; in memory, so per process (enough for one B). */
function fixedWindow(
  limit: { max: number; windowMs: number },
  now: () => number = Date.now,
): (key: string) => boolean {
  const windows = new Map<string, { start: number; count: number }>();
  return (key) => {
    const t = now();
    if (windows.size > 10_000)
      for (const [k, w] of windows) if (t - w.start >= limit.windowMs) windows.delete(k);
    const w = windows.get(key);
    if (!w || t - w.start >= limit.windowMs) {
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count++;
    return w.count <= limit.max;
  };
}
