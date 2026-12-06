import { randomHpkeKeyPair, signingKeyFromSeed, b64url, verify, fromB64url } from '@resmap/crypto';
import type { DataRequestRow } from '@resmap/db';
import { DataRequestResponse, KeyDirectory } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { buildApp, type ObservationReader } from '../src/app.ts';
import { kidOf } from '@resmap/crypto';
import type { RequestKeys } from '../src/requests/keys.ts';
import type { RequestStore } from '../src/requests/store.ts';
import { ANALYST_A, ANALYST_B, testAuth, tokenFor } from './support/auth.ts';

process.env.NODE_ENV = 'test';

// SPEC C4: analysts create requests; the API signs them with the tenant's key (ADR 0005,
// decision 5); invited organisations are never returned; tenants are kept apart.

const reader = new Proxy({} as ObservationReader, {
  get: (_, name) => (name === 'parseTradeEdge' ? () => ({}) : () => Promise.resolve(undefined)),
});
const NOW = new Date('2026-12-06T10:00:00.000Z');
const tenantKey = signingKeyFromSeed(new Uint8Array(32).fill(3));
const hpkeA = await randomHpkeKeyPair();
const hpkeB = await randomHpkeKeyPair();
const keys: RequestKeys = {
  tenants: new Map([[ANALYST_A.tenant!, { organisation: 'Tenant A ministry', key: tenantKey }]]),
  aggregators: {
    A: { hpke_pub: b64url(hpkeA.public), hpke_kid: kidOf(hpkeA.public) },
    B: { hpke_pub: b64url(hpkeB.public), hpke_kid: kidOf(hpkeB.public) },
  },
  resultPubs: { A: new Uint8Array(32), B: new Uint8Array(32) },
};

function memoryStore(owners: string[]) {
  const rows: DataRequestRow[] = [];
  const audits: Record<string, unknown>[] = [];
  const store: RequestStore = {
    targetGroupOwners: () => Promise.resolve(owners),
    insert: (r) => {
      rows.push({
        id: r.id,
        tenant: r.tenant,
        created_by: r.createdBy,
        created_at: NOW,
        request: r.request,
        invitation: r.invitation,
        aggregate: null,
      });
      audits.push(r.audit);
      return Promise.resolve();
    },
    get: (id, tenant) => Promise.resolve(rows.find((r) => r.id === id && r.tenant === tenant)),
    list: (tenant) => Promise.resolve(rows.filter((r) => r.tenant === tenant)),
    openForAggregation: () => Promise.resolve([]),
    recordResult: () => Promise.reject(new Error('not used here')),
  };
  return { store, rows, audits };
}

const OWNERS = ['company:a', 'company:b', 'company:c', 'company:d', 'company:e', 'company:f'];
const body = {
  question: 'Gallium held in stock at your German sites',
  field: 'stock',
  unit: 'kg',
  max_value: '100000',
  legal_basis: 'voluntary',
  target_group: 'group:DE:gallium',
  deadline: '2026-12-20T00:00:00.000Z',
};

function setup(owners = OWNERS, k: RequestKeys | null = keys) {
  const m = memoryStore(owners);
  const app = buildApp(reader, testAuth().deps, { store: m.store, keys: k, now: () => NOW });
  const as = async (who: typeof ANALYST_A) => ({ authorization: `Bearer ${await tokenFor(who)}` });
  return { app, as, ...m };
}

describe('creating a request (SPEC C4)', () => {
  it('signs it with the tenant’s key; the signature verifies with the published key', async () => {
    const { app, as } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_A),
      payload: body,
    });
    expect(res.statusCode).toBe(201);
    const r = DataRequestResponse.parse(res.json());
    expect(r.invited).toBe('6');
    expect(r.request).toMatchObject({
      k_min: '5',
      scale: '1000',
      issuer: { organisation: 'Tenant A ministry', kid: tenantKey.kid },
    });

    const dir = KeyDirectory.parse((await app.inject('/api/keys')).json());
    const pub = dir.tenants.find((t) => t.kid === r.request.issuer.kid)!.public;
    expect(verify('request', r.request, fromB64url(pub))).toBe(true);
    expect(r.request.aggregators).toEqual(dir.aggregators);
  });

  it('stores a signed invitation naming the organisations, but never returns them', async () => {
    const { app, as, rows, audits } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_A),
      payload: body,
    });
    const inv = rows[0]!.invitation as { owner_ids: string[] };
    expect(inv.owner_ids).toEqual(OWNERS);
    expect(verify('invitation', inv, tenantKey.public)).toBe(true);
    for (const text of [res.body, JSON.stringify(audits)]) expect(text).not.toMatch(/company:/);
    expect(audits[0]).toMatchObject({ invited: '6', legalBasis: 'voluntary', kMin: '5' });
  });

  it('refuses a group too small to ever reach k', async () => {
    const { app, as, rows } = setup(OWNERS.slice(0, 4));
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_A),
      payload: body,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json<{ error: string }>().error).toMatch(/only 4 organisation\(s\).*k = 5/);
    expect(rows).toHaveLength(0);
  });

  it.each([
    ['in less than an hour', '2026-12-06T10:30:00.000Z'],
    ['in more than 90 days', '2027-06-01T00:00:00.000Z'],
  ])('refuses a deadline %s', async (_, deadline) => {
    const { app, as } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_A),
      payload: { ...body, deadline },
    });
    expect(res.statusCode).toBe(422);
  });

  it.each(['1', '2'])(
    'refuses k = %s: a "total" of one or two companies is their figure',
    async (k) => {
      const { app, as, rows } = setup();
      const res = await app.inject({
        method: 'POST',
        url: '/api/requests',
        headers: await as(ANALYST_A),
        payload: { ...body, k_min: k },
      });
      expect(res.statusCode).toBe(400);
      expect(rows).toHaveLength(0);
    },
  );

  it('refuses numbers that could wrap the field', async () => {
    const { app, as } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_A),
      payload: { ...body, max_value: '999999999999' },
    });
    expect(res.statusCode).toBe(422);
  });

  it('a tenant without a signing key gets 503, not a request signed by someone else', async () => {
    const { app, as, rows } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_B),
      payload: body,
    });
    expect(res.statusCode).toBe(503);
    expect(rows).toHaveLength(0);
  });

  it('without configured keys, requests answer 503', async () => {
    const { app, as } = setup(OWNERS, null);
    const res = await app.inject({
      method: 'POST',
      url: '/api/requests',
      headers: await as(ANALYST_A),
      payload: body,
    });
    expect(res.statusCode).toBe(503);
    expect((await app.inject('/api/keys')).statusCode).toBe(503);
  });
});

describe('reading requests', () => {
  it('a tenant sees its own requests; another tenant gets 404 and an empty list', async () => {
    const { app, as } = setup();
    const created = DataRequestResponse.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/requests',
          headers: await as(ANALYST_A),
          payload: body,
        })
      ).json(),
    );
    const id = created.request.request_id;
    expect(
      (await app.inject({ url: `/api/requests/${id}`, headers: await as(ANALYST_A) })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: `/api/requests/${id}`, headers: await as(ANALYST_B) })).statusCode,
    ).toBe(404);
    const list = (await app.inject({ url: '/api/requests', headers: await as(ANALYST_B) })).json<{
      requests: unknown[];
    }>();
    expect(list.requests).toEqual([]);
  });
});
