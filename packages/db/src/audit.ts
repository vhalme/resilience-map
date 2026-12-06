import { createHash } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from './schema.ts';

/** Audit log: append through the database function, read, verify (ADR 0018). */

export interface AuditEntry {
  userId: string;
  /** e.g. scenario.run, scenario.open, auth.login */
  action: string;
  /** What was done. Never the identities of contributors to an aggregate (SPEC C5). */
  params: Record<string, unknown>;
}

/** Appends to the tenant's chain. Call inside `withTenant` for the same tenant. */
export async function appendAudit(
  trx: Transaction<Database> | Kysely<Database>,
  tenant: string,
  e: AuditEntry,
): Promise<{ seq: number; hash: string }> {
  const r = await sql<{ seq: string; hash: string }>`
    SELECT seq, hash FROM append_audit(${tenant}, ${e.userId}, ${e.action}, ${JSON.stringify(e.params)}::jsonb)
  `.execute(trx);
  const row = r.rows[0]!;
  return { seq: Number(row.seq), hash: row.hash };
}

export interface ChainRow {
  seq: number;
  prevHash: string;
  hash: string;
  /** The row as the database renders it for hashing (audit_canonical) */
  canonical: string;
}

/** A tenant's whole chain in order, with each row's canonical text. */
export async function readChain(
  db: Kysely<Database> | Transaction<Database>,
  tenant: string,
): Promise<ChainRow[]> {
  const r = await sql<{ seq: string; prev_hash: string; hash: string; canonical: string }>`
    SELECT a.seq, a.prev_hash, a.hash, audit_canonical(a) AS canonical
    FROM audit_log a WHERE a.tenant = ${tenant} ORDER BY a.seq
  `.execute(db);
  return r.rows.map((x) => ({
    seq: Number(x.seq),
    prevHash: x.prev_hash,
    hash: x.hash,
    canonical: x.canonical,
  }));
}

/** The latest link of every tenant's chain (for anchors). */
export async function auditHeads(
  db: Kysely<Database>,
): Promise<{ tenant: string; seq: number; hash: string }[]> {
  const r = await sql<{ tenant: string; seq: string; hash: string }>`
    SELECT tenant, seq, hash FROM audit_heads()
  `.execute(db);
  return r.rows.map((x) => ({ tenant: x.tenant, seq: Number(x.seq), hash: x.hash }));
}

export const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
export const genesis = (tenant: string) => sha256(`resmap-audit-genesis:${tenant}`);

export interface Anchor {
  tenant: string;
  seq: number;
  hash: string;
  at?: string;
}

export type Verdict =
  { ok: true; rows: number; anchorsChecked: number } | { ok: false; seq: number; problem: string };

/**
 * Recomputes every hash and link, then checks the chain against anchors kept outside the
 * database. Names the first problem found.
 *
 * - a changed row: its hash no longer matches its content;
 * - a removed row in the middle: the sequence has a gap, or the next row's link breaks;
 * - removed newest rows: an anchor names a row that is no longer there;
 * - a rewritten chain (every hash recomputed): an anchor's hash differs from the row's.
 */
export function verifyChain(tenant: string, rows: ChainRow[], anchors: Anchor[] = []): Verdict {
  let prev = genesis(tenant);
  for (const [i, r] of rows.entries()) {
    if (r.seq !== i + 1) return { ok: false, seq: i + 1, problem: 'row missing (gap in sequence)' };
    if (r.prevHash !== prev)
      return { ok: false, seq: r.seq, problem: 'link to the previous row is broken' };
    if (sha256(`${r.prevHash}\n${r.canonical}`) !== r.hash)
      return { ok: false, seq: r.seq, problem: 'row content does not match its hash (changed)' };
    prev = r.hash;
  }
  const mine = anchors.filter((a) => a.tenant === tenant);
  for (const a of mine) {
    const row = rows[a.seq - 1];
    if (!row)
      return {
        ok: false,
        seq: a.seq,
        problem: `anchored row is missing (chain ends at ${rows.length}): newest rows removed`,
      };
    if (row.hash !== a.hash)
      return { ok: false, seq: a.seq, problem: 'differs from its anchor: chain rewritten' };
  }
  return { ok: true, rows: rows.length, anchorsChecked: mine.length };
}

/** Anchors from log lines: the JSON object on each line that carries `auditAnchor` */
export function anchorsFromLines(text: string): Anchor[] {
  const out: Anchor[] = [];
  for (const line of text.split('\n')) {
    const start = line.indexOf('{');
    if (start < 0 || !line.includes('auditAnchor')) continue;
    try {
      const a = (JSON.parse(line.slice(start)) as { auditAnchor?: Anchor }).auditAnchor;
      if (
        a &&
        typeof a.tenant === 'string' &&
        Number.isInteger(a.seq) &&
        typeof a.hash === 'string'
      )
        out.push(a);
    } catch {
      // not a JSON log line
    }
  }
  return out;
}
