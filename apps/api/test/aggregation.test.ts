import { readFileSync } from 'node:fs';
import {
  fromB64url,
  sign,
  signingKeyFromSeed,
  signRequest,
  type Request,
  type Result,
} from '@resmap/crypto';
import type { AggregateRow, DataRequestRow, RecordOutcome } from '@resmap/db';
import { AggregateView, QuantitySchema } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { buildApp, type ObservationReader } from '../src/app.ts';
import { requestKeysFromEnv, type RequestKeys } from '../src/requests/keys.ts';
import type { RequestStore } from '../src/requests/store.ts';
import { AGGREGATOR_A, ANALYST_A, ANALYST_B, OWNER, testAuth, tokenFor } from './support/auth.ts';

process.env.NODE_ENV = 'test';

// SPEC C4 / PROTOCOL.md 6-7: aggregators collect requests and post results; the API
// combines them, suppresses below k and refuses what doesn't add up. Runs on the shared
// protocol test vectors, so the API combines exactly what the aggregators will produce.

const tv = JSON.parse(
  readFileSync(new URL('../../../protocol/test-vectors/v1.json', import.meta.url), 'utf8'),
) as {
  keys: {
    government: { seed: string };
    aggregators: Record<'A' | 'B', { sign_seed: string }>;
  };
  aggregator_list: unknown;
  request: Request;
  invitation: unknown;
  expected: { results: Record<'A' | 'B', Result> };
};

const reader = new Proxy({} as ObservationReader, {
  get: (_, name) => (name === 'parseTradeEdge' ? () => ({}) : () => Promise.resolve(undefined)),
});
const AFTER_DEADLINE = new Date('2026-12-20T00:05:00.000Z');
const government = signingKeyFromSeed(fromB64url(tv.keys.government.seed));
const keys: RequestKeys = requestKeysFromEnv({
  TENANT_SIGNING_KEYS: JSON.stringify({
    [ANALYST_A.tenant!]: { organisation: 'Tenant A ministry', seed: tv.keys.government.seed },
  }),
  AGGREGATOR_LIST: JSON.stringify(tv.aggregator_list),
})!;
const partyKey = (p: 'A' | 'B') => signingKeyFromSeed(fromB64url(tv.keys.aggregators[p].sign_seed));
const resign = (p: 'A' | 'B', changes: Partial<Result>) =>
  sign<Result>('result', { ...tv.expected.results[p], ...changes }, partyKey(p));

/** In-memory store with the same rules as @resmap/db's (tested against Postgres there). */
function memoryStore(request: Request = tv.request) {
  const row: DataRequestRow = {
    id: request.request_id,
    tenant: ANALYST_A.tenant!,
    created_by: ANALYST_A.userId,
    created_at: new Date('2026-12-06T09:00:00.000Z'),
    request,
    invitation: tv.invitation,
    aggregate: null,
  };
  const results = new Map<'A' | 'B', unknown>();
  const store: RequestStore = {
    targetGroupOwners: () => Promise.resolve([]),
    insert: () => Promise.reject(new Error('not used')),
    get: (id, tenant) => Promise.resolve(id === row.id && tenant === row.tenant ? row : undefined),
    list: (tenant) => Promise.resolve(tenant === row.tenant ? [row] : []),
    forOwner: () => Promise.reject(new Error('not used here')),
    openForAggregation: () =>
      Promise.resolve(
        row.aggregate
          ? []
          : [{ id: row.id, request, invitation: tv.invitation, received: [...results.keys()] }],
      ),
    recordResult: (r, rules): Promise<RecordOutcome> => {
      if (r.requestId !== row.id) return Promise.resolve({ kind: 'unknown_request' });
      if (row.aggregate || results.has(r.party)) return Promise.resolve({ kind: 'duplicate' });
      const refusal = rules.admit(request);
      if (refusal) return Promise.resolve({ kind: 'refused', reason: refusal });
      results.set(r.party, r.result);
      if (results.size < 2) return Promise.resolve({ kind: 'waiting' });
      const c = rules.decide({ A: results.get('A'), B: results.get('B') }, request);
      const aggregate: AggregateRow = {
        request_id: row.id,
        tenant: row.tenant,
        ...c,
        combined_at: AFTER_DEADLINE,
      };
      row.aggregate = aggregate;
      return Promise.resolve({ kind: 'combined', aggregate });
    },
  };
  return { store, row };
}

function setup(opts: { request?: Request; now?: Date } = {}) {
  const m = memoryStore(opts.request);
  const app = buildApp(reader, testAuth().deps, {
    store: m.store,
    keys,
    now: () => opts.now ?? AFTER_DEADLINE,
  });
  const as = async (who: typeof ANALYST_A) => ({ authorization: `Bearer ${await tokenFor(who)}` });
  const post = async (result: Result) =>
    app.inject({
      method: 'POST',
      url: '/api/aggregation/results',
      headers: await as(AGGREGATOR_A),
      payload: result,
    });
  const view = async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/requests/${tv.request.request_id}`,
      headers: await as(ANALYST_A),
    });
    return AggregateView.nullable().parse(res.json<{ aggregate: unknown }>().aggregate);
  };
  return { app, as, post, view, ...m };
}

describe('who may call the aggregation routes', () => {
  it.each([
    ['an analyst', ANALYST_A, 403],
    ['an owner', OWNER, 403],
    ['an aggregator', AGGREGATOR_A, 200],
  ] as const)('%s: %i', async (_, who, status) => {
    const { app, as } = setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/aggregation/requests',
      headers: await as(who),
    });
    expect(res.statusCode).toBe(status);
  });

  it('nobody without a token', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/aggregation/requests' });
    expect(res.statusCode).toBe(401);
  });
});

describe('aggregators collect requests (PROTOCOL.md 7)', () => {
  it('lists open requests with their invitations and who has reported', async () => {
    const { app, as, post } = setup();
    await post(tv.expected.results.A);
    const res = await app.inject({
      method: 'GET',
      url: '/api/aggregation/requests',
      headers: await as(AGGREGATOR_A),
    });
    const items = res.json<{ items: { request: Request; received: string[] }[] }>().items;
    expect(items).toHaveLength(1);
    expect(items[0]!.request).toEqual(tv.request);
    expect(items[0]!.received).toEqual(['A']);
  });
});

describe('results and combination (PROTOCOL.md 6)', () => {
  it('combines A and B into the vectors’ total, as a synthetic Quantity', async () => {
    const { post, view } = setup();
    expect((await post(tv.expected.results.A)).json()).toEqual({ status: 'waiting' });
    expect(await view()).toBeNull();
    const res = await post(tv.expected.results.B);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'combined' });

    const a = (await view())!;
    expect(a).toMatchObject({ status: 'ok', exact: '101757.749', count: '5', reason: null });
    const q = QuantitySchema.parse(a.value);
    expect(q).toMatchObject({ p50: 101757.749, unit: 'kg', basis: 'reported', synthetic: true });
    expect(q.source.id).toBe(`request:${tv.request.request_id}`);
  });

  it('suppresses below k: the count, never the total', async () => {
    const { type: _t, v: _v, signature: _s, ...fields } = tv.request;
    const { post, view } = setup({ request: signRequest({ ...fields, k_min: '6' }, government) });
    await post(tv.expected.results.A);
    await post(tv.expected.results.B);
    expect(await view()).toMatchObject({
      status: 'suppressed',
      value: null,
      exact: null,
      count: '5',
    });
  });

  it('refuses to combine when A and B counted different answers', async () => {
    const { post, view } = setup();
    await post(tv.expected.results.A);
    await post(resign('B', { owners_mac: tv.expected.results.A.owners_mac.replace(/^./, 'x') }));
    expect(await view()).toMatchObject({ status: 'inconsistent', value: null, count: null });
  });

  it('rejects a total above count x max', async () => {
    const { post, view } = setup();
    await post(tv.expected.results.A);
    await post(resign('B', { sum: '1152921504606846975' })); // shifts the total by about p/2
    expect(await view()).toMatchObject({ status: 'rejected', value: null });
  });

  it('refuses a result before the deadline, and stores nothing', async () => {
    const { post, view } = setup({ now: new Date('2026-12-19T23:59:59.000Z') });
    const res = await post(tv.expected.results.A);
    expect(res.statusCode).toBe(422);
    expect(res.json<{ error: string }>().error).toMatch(/deadline/);
    expect(await view()).toBeNull();
  });

  it('refuses a result not signed by the listed aggregator for its party', async () => {
    const { post } = setup();
    const forged = sign<Result>('result', { ...tv.expected.results.B }, partyKey('A'));
    expect((await post(forged)).statusCode).toBe(422);
    const altered = { ...tv.expected.results.A, sum: '1' };
    expect((await post(altered)).statusCode).toBe(422);
  });

  it('takes one result per party', async () => {
    const { post } = setup();
    await post(tv.expected.results.A);
    expect((await post(tv.expected.results.A)).statusCode).toBe(409);
  });

  it('refuses a result for an unknown request', async () => {
    const { post } = setup();
    const res = await post(resign('A', { request_id: '00000000-0000-4000-8000-000000000000' }));
    expect(res.statusCode).toBe(422);
  });

  it('another tenant sees neither the request nor its aggregate', async () => {
    const { app, as, post } = setup();
    await post(tv.expected.results.A);
    await post(tv.expected.results.B);
    const res = await app.inject({
      method: 'GET',
      url: `/api/requests/${tv.request.request_id}`,
      headers: await as(ANALYST_B),
    });
    expect(res.statusCode).toBe(404);
  });
});
