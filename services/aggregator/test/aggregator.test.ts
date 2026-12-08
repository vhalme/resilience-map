import { combine, fromB64url, verify, type Party, type Receipt } from '@resmap/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator.ts';
import { postgresStore } from '../src/postgres/store.ts';
import type { Store } from '../src/store.ts';
import { memoryStore } from './support/memory-store.ts';
import { freshDb, pgUrl, silent } from './support/postgres.ts';
import { CLOSE_AT, tv, vectorConfig } from './support/vectors.ts';

// PROTOCOL.md 5.2 and 5.4 on the shared test vectors, for A and for B (the same service
// under another operator, ADR 0021): each takes exactly the requests the vectors say it
// should, gives every submission the vectors' code, and computes the vectors' result, byte
// for byte. Runs on the in-memory store and on Postgres.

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
const cases = stores.flatMap(([name, make]) =>
  (['A', 'B'] as const).map((party) => [party, name, make] as const),
);

describe.each(cases)('aggregator %s on the test vectors (%s store)', (party, _name, makeStore) => {
  let store: Store;
  let drop: () => Promise<void>;
  let clock = ISSUED;
  let aggregator: Aggregator;
  const signPub = fromB64url(tv.aggregator_list.aggregators[party].sign_pub);

  beforeAll(async () => {
    ({ store, drop } = await makeStore());
    aggregator = new Aggregator({
      config: vectorConfig(party),
      store,
      now: () => clock,
      log: silent,
    });
  });
  afterAll(() => drop());

  it.each(tv.request_cases)('request: $name', async (c) => {
    // A fresh aggregator per case: the cases share one request id
    const fresh = new Aggregator({
      config: vectorConfig(party),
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

  it('accepts every vector submission with a receipt signed by this party', async () => {
    for (const s of tv.submissions) {
      clock = new Date(s.received_at);
      const out = await aggregator.submit(s[party]);
      expect(out.ok, s.label).toBe(true);
      const receipt = (out as { receipt: Receipt }).receipt;
      expect(receipt).toMatchObject({
        submission_id: s[party].submission_id,
        request_id: tv.request.request_id,
        party,
        received_at: s.received_at,
        kid: tv.aggregator_list.aggregators[party].sign_kid,
      });
      expect(verify('receipt', { ...receipt }, signPub)).toBe(true);
    }
  });

  it('rejects the other party’s share', async () => {
    const other: Party = party === 'A' ? 'B' : 'A';
    const s = tv.submissions[0]!;
    clock = new Date(s.received_at);
    expect(await aggregator.submit(s[other])).toEqual({ ok: false, code: 'wrong_party' });
  });

  it.each(tv.negative.filter((n) => n.party === party))('rejects: $name', async (n) => {
    clock = new Date(n.received_at);
    expect(await aggregator.submit(n.submission)).toEqual({ ok: false, code: n.expected });
  });

  it('computes the vectors’ result after the deadline, and deletes the shares', async () => {
    clock = new Date(Date.parse(tv.request.deadline) - 1);
    expect(await aggregator.closeDue()).toEqual([]);

    clock = CLOSE_AT;
    expect(await aggregator.closeDue()).toEqual([tv.expected.results[party]]);
    expect(await aggregator.closeDue()).toEqual([]); // once only
    expect(await aggregator.unpostedResults()).toEqual([tv.expected.results[party]]);
    await aggregator.markPosted(tv.request.request_id);
    expect(await aggregator.unpostedResults()).toEqual([]);
  });

  it('refuses a submission once the result is computed', async () => {
    // A late owner whose clock check passed, arriving at storage after closing
    const s = tv.submissions[0]!;
    clock = new Date(s.received_at);
    expect(await aggregator.submit(s[party])).toEqual({ ok: false, code: 'late' });
  });
});

describe('A and B together', () => {
  it('produce results the API combines into the vectors’ total', async () => {
    const results = {} as Record<Party, Awaited<ReturnType<Aggregator['closeDue']>>[number]>;
    for (const party of ['A', 'B'] as const) {
      let clock = ISSUED;
      const agg = new Aggregator({
        config: vectorConfig(party),
        store: memoryStore(),
        now: () => clock,
        log: silent,
      });
      await agg.consider(tv.request, tv.invitation);
      for (const s of tv.submissions) {
        clock = new Date(s.received_at);
        await agg.submit(s[party]);
      }
      clock = CLOSE_AT;
      results[party] = (await agg.closeDue())[0]!;
    }
    const combined = combine({
      request: tv.request,
      results,
      resultPubs: {
        A: fromB64url(tv.aggregator_list.aggregators.A.sign_pub),
        B: fromB64url(tv.aggregator_list.aggregators.B.sign_pub),
      },
    });
    expect(combined).toMatchObject({ status: 'ok', value: '101757.749', count: 5 });
  });
});
