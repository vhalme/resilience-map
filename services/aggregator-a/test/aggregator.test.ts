import { fromB64url, verify, type Receipt } from '@resmap/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator.ts';
import { postgresStore } from '../src/postgres/store.ts';
import type { Store } from '../src/store.ts';
import { memoryStore } from './support/memory-store.ts';
import { freshDb, pgUrl, silent } from './support/postgres.ts';
import { CLOSE_AT, tv, vectorConfig } from './support/vectors.ts';

// PROTOCOL.md 5.2 and 5.4 on the shared test vectors: aggregator A takes exactly the
// requests the vectors say it should, gives every submission the vectors' code, and computes
// the vectors' result, byte for byte. Runs on the in-memory store and on Postgres.

const ISSUED = new Date(tv.request.issued_at);

const stores: [string, () => Promise<{ store: Store; drop: () => Promise<void> }>][] = [
  ['memory', () => Promise.resolve({ store: memoryStore(), drop: () => Promise.resolve() })],
];
if (pgUrl)
  stores.push([
    'Postgres',
    async () => {
      const { db, drop } = await freshDb();
      return { store: postgresStore(db), drop };
    },
  ]);

describe.each(stores)('aggregator A on the test vectors (%s store)', (_name, makeStore) => {
  let store: Store;
  let drop: () => Promise<void>;
  let clock = ISSUED;
  let aggregator: Aggregator;
  const signPub = fromB64url(tv.aggregator_list.aggregators.A.sign_pub);

  beforeAll(async () => {
    ({ store, drop } = await makeStore());
    aggregator = new Aggregator({ config: vectorConfig(), store, now: () => clock, log: silent });
  });
  afterAll(() => drop());

  it.each(tv.request_cases)('request: $name', async (c) => {
    // A fresh aggregator per case: the cases share one request id
    const fresh = new Aggregator({
      config: vectorConfig(),
      store: memoryStore(),
      now: () => ISSUED,
      log: silent,
    });
    const out = await fresh.consider(c.request, c.invitation);
    expect(out).toBe(c.expected.aggregator === 'ok' ? 'taken' : c.expected.aggregator);
  });

  it('takes the vector request once, and a refused copy does not block it', async () => {
    const unlisted = tv.request_cases.find((c) => c.expected.aggregator === 'unlisted_aggregator')!;
    expect(await aggregator.consider(unlisted.request, unlisted.invitation)).toBe(
      'unlisted_aggregator',
    );
    expect(await aggregator.consider(tv.request, tv.invitation)).toBe('taken');
    expect(await aggregator.consider(tv.request, tv.invitation)).toBe('known');
  });

  it('accepts every vector submission with a receipt signed by A', async () => {
    for (const s of tv.submissions) {
      clock = new Date(s.received_at);
      const out = await aggregator.submit(s.A);
      expect(out.ok, s.label).toBe(true);
      const receipt = (out as { receipt: Receipt }).receipt;
      expect(receipt).toMatchObject({
        submission_id: s.A.submission_id,
        request_id: tv.request.request_id,
        party: 'A',
        received_at: s.received_at,
        kid: tv.aggregator_list.aggregators.A.sign_kid,
      });
      expect(verify('receipt', { ...receipt }, signPub)).toBe(true);
    }
  });

  it.each(tv.negative.filter((n) => n.party === 'A'))('rejects: $name', async (n) => {
    clock = new Date(n.received_at);
    expect(await aggregator.submit(n.submission)).toEqual({ ok: false, code: n.expected });
  });

  it('computes the vectors’ result after the deadline, and deletes the shares', async () => {
    clock = new Date(Date.parse(tv.request.deadline) - 1);
    expect(await aggregator.closeDue()).toEqual([]);

    clock = CLOSE_AT;
    expect(await aggregator.closeDue()).toEqual([tv.expected.results.A]);
    expect(await aggregator.closeDue()).toEqual([]); // once only
    expect(await aggregator.unpostedResults()).toEqual([tv.expected.results.A]);
    await aggregator.markPosted(tv.request.request_id);
    expect(await aggregator.unpostedResults()).toEqual([]);
  });

  it('refuses a submission once the result is computed', async () => {
    // A late owner whose clock check passed, arriving at storage after closing
    const s = tv.submissions[0]!;
    clock = new Date(s.received_at);
    expect(await aggregator.submit(s.A)).toEqual({ ok: false, code: 'late' });
  });
});
