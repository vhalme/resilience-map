/**
 * Audit anchors (ADR 0018, 3): every few minutes, the latest link of each tenant's chain goes
 * to the log stream, which Loki stores outside the database. Someone who later deletes the
 * newest audit rows, or rewrites the chain, cannot change what was already logged.
 */

export interface Head {
  tenant: string;
  seq: number;
  hash: string;
}

/** The field the verifier looks for in log lines */
export const ANCHOR_FIELD = 'auditAnchor';

export function startAnchoring(opts: {
  heads: () => Promise<Head[]>;
  log: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
  intervalMs: number;
  now?: () => Date;
}): () => void {
  const now = opts.now ?? (() => new Date());
  const anchor = async () => {
    try {
      for (const h of await opts.heads())
        opts.log.info({ [ANCHOR_FIELD]: { ...h, at: now().toISOString() } }, 'audit anchor');
    } catch (err) {
      // A missed anchor weakens the guarantee for a while; it must be visible, not fatal.
      opts.log.warn({ err }, 'audit anchor failed');
    }
  };
  void anchor();
  const timer = setInterval(() => void anchor(), opts.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
