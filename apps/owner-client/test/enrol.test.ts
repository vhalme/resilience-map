import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
  certify,
  fromB64url,
  signingKeyFromSeed,
  verifyEnrolment,
  type AggregatorList,
  type Enrolment,
} from '@resmap/crypto';
import { describe, expect, it } from 'vitest';
import { enrol } from '../src/main/enrol.ts';
import { KeyStore, type SecretBox } from '../src/main/keys.ts';

// PROTOCOL.md 5.3 from the owner's side: the client sends a signed enrolment with the
// typed code, and keeps the certificate only if it checks out. B is a stand-in that
// really certifies, with the test vectors' certification key.

const tv = JSON.parse(
  readFileSync(new URL('../../../protocol/test-vectors/v1.json', import.meta.url), 'utf8'),
) as { aggregator_list: AggregatorList; keys: { certification: { seed: string } } };
const certification = signingKeyFromSeed(fromB64url(tv.keys.certification.seed));
const ORG = 'company:demo-radar-systems';
const CODE = 'BSIDHCZLHJG2SMDWNBLIFQAFDRVHZO3H';
const NOW = new Date('2026-12-08T10:00:00.000Z');

const box: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};

/** B: accepts only CODE for ORG, certifies the enrolment's key; `twist` lets a test lie */
function fakeB(twist: (cert: ReturnType<typeof certify>) => object = (c) => c) {
  const received: Enrolment[] = [];
  const fetch = (_url: string | URL, init?: RequestInit) => {
    const e = JSON.parse(init?.body as string) as Enrolment;
    received.push(e);
    if (!verifyEnrolment(e) || e.code !== CODE || e.owner_id !== ORG)
      return Promise.resolve(Response.json({ code: 'enrolment_refused' }, { status: 422 }));
    const cert = certify(
      {
        owner_id: e.owner_id,
        owner_pub: fromB64url(e.owner_pub),
        owner_kid: e.owner_kid,
        valid_from: NOW.toISOString(),
        valid_until: '2027-12-08T10:00:00.000Z',
      },
      certification,
    );
    return Promise.resolve(Response.json(twist(cert)));
  };
  return { fetch: fetch as typeof globalThis.fetch, received };
}

const setup = async () => new KeyStore(await mkdtemp(join(tmpdir(), 'owner-enrol-')), box);
const run = (
  keys: KeyStore,
  b: ReturnType<typeof fakeB>,
  typedCode = 'bsid-hczl-hjg2-smdw-nbli-fqaf-drvh-zo3h',
) =>
  enrol({
    organisation: ORG,
    typedCode,
    keys,
    bUrl: 'http://b.test',
    list: tv.aggregator_list,
    now: () => NOW,
    fetch: b.fetch,
  });

describe('enrolment with B', () => {
  it('sends the typed code, normalised and signed, and keeps a genuine certificate', async () => {
    const keys = await setup();
    const b = fakeB();
    const r = await run(keys, b);
    expect(r.ok).toBe(true);
    expect(b.received[0]!.code).toBe(CODE);
    const { key, certificate } = await keys.load(ORG);
    expect(certificate?.owner_kid).toBe(key.kid);
  });

  it('explains a refused code, and keeps nothing', async () => {
    const keys = await setup();
    const r = await run(keys, fakeB(), 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
    expect(r).toMatchObject({
      ok: false,
      error: expect.stringMatching(/refused the code/) as unknown,
    });
    expect((await keys.load(ORG)).certificate).toBeNull();
  });

  it('does not send something that cannot be a code', async () => {
    const b = fakeB();
    expect((await run(await setup(), b, 'hello')).ok).toBe(false);
    expect(b.received).toEqual([]);
  });

  it('refuses a certificate for another key, another organisation, or not signed by B', async () => {
    for (const twist of [
      (c: object) => ({ ...c, owner_kid: 'someone-else' }),
      (c: object) => ({ ...c, owner_id: 'company:other' }),
      (c: object) => ({ ...c, valid_until: '2099-01-01T00:00:00.000Z' }), // altered: bad signature
    ]) {
      const keys = await setup();
      const r = await run(keys, fakeB(twist));
      expect(r).toMatchObject({ ok: false });
      expect((await keys.load(ORG)).certificate).toBeNull();
    }
  });
});
