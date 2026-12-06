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
  /** Called after every tenant's head was logged (feeds the "anchors missing" alert) */
  onAnchored?: (at: Date) => void;
}): () => void {
  const now = opts.now ?? (() => new Date());
  const anchor = async () => {
    try {
      const at = now();
      for (const h of await opts.heads()) {
        const anchor = { [ANCHOR_FIELD]: { ...h, at: at.toISOString() } };
        // The anchor is in the message too, so a log store that keeps only the line (Loki
        // over OTLP keeps fields as metadata) still keeps it verbatim (ADR 0019, 5).
        opts.log.info(anchor, JSON.stringify(anchor));
      }
      opts.onAnchored?.(at);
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
