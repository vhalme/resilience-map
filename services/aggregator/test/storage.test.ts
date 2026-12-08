import { randomUUID } from 'node:crypto';
import { b64url, hex, parseUint, toBytes8, type Request, type Result } from '@resmap/crypto';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator.ts';
import { createDb, type AggregatorDatabase } from '../src/postgres/db.ts';
import { postgresStore } from '../src/postgres/store.ts';
import type { Store } from '../src/store.ts';
import { freshDb, pgUrl, silent } from './support/postgres.ts';
import { CLOSE_AT, tv, vectorConfig } from './support/vectors.ts';

// What aggregator A's database holds (PROTOCOL.md 5.4, ADR 0020): ciphertexts while a
// request is open, never a value or a share in the clear, and nothing per owner once the
// result is computed. Read straight from Postgres, the way someone with a copy would.

/** Every row of every table in the schema, as JSON text. */
async function dump(db: Kysely<AggregatorDatabase>): Promise<string> {
  const tables = await sql<{ table_name: string }>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`.execute(db);
  const parts: string[] = [];
  for (const { table_name } of tables.rows) {
    const rows = await sql<{ j: string }>`
      SELECT row_to_json(t)::text AS j FROM ${sql.table(table_name)} t`.execute(db);
    parts.push(...rows.rows.map((r) => r.j));
  }
  return parts.join('\n');
}

/**
 * The secrets to look for: each owner's value and scaled value, and both parties' shares in
 * every encoding the code uses (decimal, 8 bytes as base64url and hex). Numbers shorter than
 * four digits are left out: they occur in any timestamp.
 */
const secrets = [
  ...tv.submissions.flatMap((s) => [s.value, s.scaled]),
  ...(['A', 'B'] as const).flatMap((p) =>
    tv.expected.shares[p].flatMap(({ share }) => {
      const bytes = toBytes8(parseUint(share));
      return [share, b64url(bytes), hex(bytes)];
    }),
  ),
].filter((s) => s.length >= 4);

/** A secret as a whole token, not as part of a longer base64url or decimal string */
const found = (text: string) =>
  secrets.filter((s) => new RegExp(`(?<![0-9A-Za-z_-])${s}(?![0-9A-Za-z_-])`).test(text));

describe.skipIf(!pgUrl)('aggregator A storage (Postgres)', () => {
  let db: Kysely<AggregatorDatabase>;
  let drop: () => Promise<void>;
  let clock = new Date(tv.request.issued_at);
  let aggregator: Aggregator;

  beforeAll(async () => {
    ({ db, drop } = await freshDb());
    aggregator = new Aggregator({
      config: vectorConfig(),
      store: postgresStore(db),
      now: () => clock,
      log: silent,
    });
    await aggregator.consider(tv.request, tv.invitation);
    for (const s of tv.submissions) {
      clock = new Date(s.received_at);
      expect((await aggregator.submit(s.A)).ok).toBe(true);
    }
  });
  afterAll(() => drop());

  it('the search finds a secret when one is there (control)', () => {
    const share = tv.expected.shares.A[0]!.share;
    expect(found(JSON.stringify({ share }))).toEqual([share]);
    expect(secrets.length).toBeGreaterThan(20);
  });

  it('holds one ciphertext per owner while open, and no value or share in the clear', async () => {
    const count = await db
      .selectFrom('submission')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(5); // owner-2's update replaced its first answer
    expect(found(await dump(db))).toEqual([]);
  });

  it('holds nothing per owner after the result, only the signed sum', async () => {
    clock = CLOSE_AT;
    await aggregator.closeDue();
    const text = await dump(db);
    expect(found(text)).toEqual([]);
    expect(await db.selectFrom('submission').selectAll().execute()).toEqual([]);
    expect(text).toContain(tv.expected.results.A.sum);
  });
});

describe.skipIf(!pgUrl)('aggregator A closing races (Postgres)', () => {
  let store: Store;
  let drop: () => Promise<void>;
  beforeAll(async () => {
    const fresh = await freshDb();
    store = postgresStore(fresh.db);
    drop = fresh.drop;
  });
  afterAll(() => drop());

  it('a submission racing the close is either counted or refused, never lost', async () => {
    const sub = (owner: string) => ({
      ownerId: owner,
      submissionId: randomUUID(),
      enc: 'e',
      ct: 'c',
      receivedAt: new Date(),
    });
    for (let round = 0; round < 10; round++) {
      const request = { ...tv.request, request_id: randomUUID() } as Request;
      const id = request.request_id;
      await store.takeRequest({
        request,
        invitation: tv.invitation,
        governmentKid: 'k',
        takenAt: new Date(),
      });
      for (const owner of ['o1', 'o2', 'o3']) await store.storeSubmission(id, sub(owner));

      let counted = -1;
      const [stored] = await Promise.all([
        store.storeSubmission(id, sub('o4')),
        store.closeRequest(
          id,
          (subs) => {
            counted = subs.length;
            return Promise.resolve({ count: String(subs.length) } as Result);
          },
          new Date(),
        ),
      ]);
      // Stored means it was in the sum; refused ('closed') means it was not
      expect(counted).toBe(stored === 'stored' ? 4 : 3);
      expect(await store.storeSubmission(id, sub('o5'))).toBe('closed');
    }
  });
});

describe.skipIf(!pgUrl)('aggregator database client (Postgres)', () => {
  it('survives its idle connection being terminated, and reconnects', async () => {
    const { db, drop } = await freshDb();
    const other = createDb(pgUrl!);
    try {
      const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(db);
      await sql`SELECT pg_terminate_backend(${rows[0]!.pid})`.execute(other);
      await new Promise((r) => setTimeout(r, 200));
      expect(await db.selectFrom('submission').selectAll().execute()).toEqual([]);
    } finally {
      await other.destroy();
      await drop();
    }
  });
});
