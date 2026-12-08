import { fromB64url, verify, type Certificate } from '@resmap/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Aggregator, CERTIFICATE_DAYS } from '../src/aggregator.ts';
import { postgresStore } from '../src/postgres/store.ts';
import type { Store } from '../src/store.ts';
import { memoryStore } from './support/memory-store.ts';
import { freshDb, pgUrl, silent } from './support/postgres.ts';
import { tv, vectorConfig } from './support/vectors.ts';

// PROTOCOL.md 5.3, ADR 0020 decision 3: B certifies an owner's key against a one-time code
// from B's operator. Every failure looks the same from outside; a forged enrolment does not
// use up the code; a code works once, for its owner, before it expires.

const NOW = new Date('2026-12-08T10:00:00.000Z');
const certificationPub = fromB64url(tv.keys.certification.public);
const valid = tv.enrolment.cases.find((c) => c.valid)!.enrolment;
const invalid = tv.enrolment.cases.filter((c) => !c.valid);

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

describe.each(stores)('enrolment at B (%s store)', (_name, makeStore) => {
  let store: Store;
  let drop: () => Promise<void>;
  const clock = NOW;
  let b: Aggregator;
  const issue = (ownerId = valid.owner_id, days = 30) =>
    store.issueEnrolmentCode({
      codeHash: tv.enrolment.code_hash,
      ownerId,
      issuedAt: clock,
      expiresAt: new Date(clock.getTime() + days * 86_400_000),
    });

  beforeAll(async () => {
    ({ store, drop } = await makeStore());
    b = new Aggregator({ config: vectorConfig('B'), store, now: () => clock, log: silent });
    await issue();
  });
  afterAll(() => drop());

  it.each(invalid)('refuses, without using up the code: $name', async (c) => {
    expect(await b.enrol(c.enrolment)).toEqual({ ok: false, code: 'enrolment_refused' });
  });

  it('certifies the owner’s key for a year with a valid code', async () => {
    const out = await b.enrol(valid);
    expect(out.ok).toBe(true);
    const cert = (out as { certificate: Certificate }).certificate;
    expect(cert).toMatchObject({
      owner_id: valid.owner_id,
      owner_pub: valid.owner_pub,
      owner_kid: valid.owner_kid,
      valid_from: NOW.toISOString(),
      kid: tv.keys.certification.kid,
    });
    expect(Date.parse(cert.valid_until) - NOW.getTime()).toBe(CERTIFICATE_DAYS * 86_400_000);
    expect(verify('certificate', { ...cert }, certificationPub)).toBe(true);
    expect((await store.listEnrolmentCodes())[0]!.usedAt).toEqual(NOW);
  });

  it('refuses the same code a second time', async () => {
    expect(await b.enrol(valid)).toEqual({ ok: false, code: 'enrolment_refused' });
  });
});

describe('enrolment codes that do not qualify', () => {
  const b = (store: Store, at: Date) =>
    new Aggregator({ config: vectorConfig('B'), store, now: () => at, log: silent });

  it('refuses a code issued to another owner', async () => {
    const store = memoryStore();
    await store.issueEnrolmentCode({
      codeHash: tv.enrolment.code_hash,
      ownerId: 'synthetic:someone-else',
      issuedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 86_400_000),
    });
    expect((await b(store, NOW).enrol(valid)).ok).toBe(false);
  });

  it('refuses an expired code', async () => {
    const store = memoryStore();
    await store.issueEnrolmentCode({
      codeHash: tv.enrolment.code_hash,
      ownerId: valid.owner_id,
      issuedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 86_400_000),
    });
    expect((await b(store, new Date(NOW.getTime() + 86_400_000)).enrol(valid)).ok).toBe(false);
  });

  it('A does not certify, whatever it is sent', async () => {
    const store = memoryStore();
    await store.issueEnrolmentCode({
      codeHash: tv.enrolment.code_hash,
      ownerId: valid.owner_id,
      issuedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 86_400_000),
    });
    const a = new Aggregator({ config: vectorConfig('A'), store, now: () => NOW, log: silent });
    expect(a.certifies).toBe(false);
    expect(await a.enrol(valid)).toEqual({ ok: false, code: 'enrolment_refused' });
  });
});

describe.skipIf(!pgUrl)('enrolment races (Postgres)', () => {
  it('two attempts with one code: exactly one certificate', async () => {
    const { db, drop } = await freshDb();
    try {
      const store = postgresStore(db);
      await store.issueEnrolmentCode({
        codeHash: tv.enrolment.code_hash,
        ownerId: valid.owner_id,
        issuedAt: NOW,
        expiresAt: new Date(NOW.getTime() + 86_400_000),
      });
      const b = new Aggregator({
        config: vectorConfig('B'),
        store,
        now: () => NOW,
        log: silent,
      });
      const outs = await Promise.all([b.enrol(valid), b.enrol(valid), b.enrol(valid)]);
      expect(outs.filter((o) => o.ok)).toHaveLength(1);
      const n = await db.selectFrom('certificate').selectAll().execute();
      expect(n).toHaveLength(1);
    } finally {
      await drop();
    }
  });
});
