import { readFileSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { describe, expect, it } from 'vitest';
import { canonical } from '../src/canonical.ts';
import { fromHex, hex, utf8 } from '../src/encoding.ts';
import { fromBytes8, mod, P, randomElement, split, sum, toBytes8 } from '../src/field.ts';
import { hpkeKeyPairFromIkm, open, seal } from '../src/hpke.ts';
import { sign, signingKeyFromSeed, verify } from '../src/sign.ts';

// The libraries do the cryptography; these tests check that we call them right, against the
// standards' own published vectors.

describe('Ed25519 (RFC 8032, section 7.1, test 1)', () => {
  it('matches the RFC', () => {
    const secret = fromHex('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
    expect(hex(ed25519.getPublicKey(secret))).toBe(
      'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    );
    expect(hex(ed25519.sign(new Uint8Array(), secret))).toBe(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
  });
});

describe('HPKE (RFC 9180, our suite, base mode)', () => {
  const tv = JSON.parse(
    readFileSync(new URL('./fixtures/rfc9180-x25519-chacha.json', import.meta.url), 'utf8'),
  ) as {
    ikmE: string;
    ikmR: string;
    pkRm: string;
    skRm: string;
    enc: string;
    info: string;
    encryptions: { aad: string; pt: string; ct: string }[];
  };

  it('derives the RFC’s recipient key pair', async () => {
    const kp = await hpkeKeyPairFromIkm(fromHex(tv.ikmR));
    expect(hex(kp.public)).toBe(tv.pkRm);
    expect(hex(kp.private)).toBe(tv.skRm);
  });

  it('seals the RFC’s first message to its ciphertext, and opens it', async () => {
    const e = tv.encryptions[0]!;
    const sealed = await seal({
      recipientPublic: fromHex(tv.pkRm),
      info: fromHex(tv.info),
      aad: fromHex(e.aad),
      plaintext: fromHex(e.pt),
      ephemeralIkm: fromHex(tv.ikmE),
    });
    expect(hex(sealed.enc)).toBe(tv.enc);
    expect(hex(sealed.ct)).toBe(e.ct);
    const pt = await open({
      recipientPrivate: fromHex(tv.skRm),
      enc: fromHex(tv.enc),
      info: fromHex(tv.info),
      aad: fromHex(e.aad),
      ct: fromHex(e.ct),
    });
    expect(hex(pt)).toBe(e.pt);
  });

  it('refuses a ciphertext opened with other associated data', async () => {
    const e = tv.encryptions[0]!;
    await expect(
      open({
        recipientPrivate: fromHex(tv.skRm),
        enc: fromHex(tv.enc),
        info: fromHex(tv.info),
        aad: utf8('another request'),
        ct: fromHex(e.ct),
      }),
    ).rejects.toThrow();
  });
});

describe('field and shares (PROTOCOL.md 1, 4)', () => {
  const rng = (n: number) => crypto.getRandomValues(new Uint8Array(n));

  it('p is 2^61 - 1', () => expect(P).toBe(2305843009213693951n));

  it('two shares add up to the value, for edge values too', () => {
    for (const x of [0n, 1n, 123456789n, P - 1n]) {
      const s = split(x, rng);
      expect(mod(s.A + s.B)).toBe(x);
      expect(s.A < P && s.B < P).toBe(true);
    }
  });

  it('sums of shares add up to the sum of values', () => {
    const values = [5n, 700n, 0n, 99_999n];
    const shares = values.map((v) => split(v, rng));
    expect(mod(sum(shares.map((s) => s.A)) + sum(shares.map((s) => s.B)))).toBe(99_999n + 705n);
  });

  it('rejection sampling never returns p or more, and does not bias', () => {
    // A source that first yields 2^61 - 1 (= p, must be rejected), then 5
    const seq = [toBytes8(P), toBytes8((1n << 64n) - 1n), toBytes8(5n)];
    expect(randomElement(() => seq.shift()!)).toBe(5n);
  });

  it('8-byte encoding round-trips', () => {
    expect(fromBytes8(toBytes8(P - 1n))).toBe(P - 1n);
    expect(hex(toBytes8(1n))).toBe('0000000000000001');
  });
});

describe('canonical JSON (PROTOCOL.md 2)', () => {
  it('sorts keys, drops whitespace, escapes like JSON.stringify', () => {
    expect(canonical({ b: 'x', a: ['1', { d: '', c: 'é\n"\u0001' }] })).toBe(
      '{"a":["1",{"c":"é\\n\\"\\u0001","d":""}],"b":"x"}',
    );
  });

  it('sorts by UTF-16 code units (RFC 8785), not by locale', () => {
    expect(canonical({ é: '1', z: '2', Z: '3' })).toBe('{"Z":"3","z":"2","é":"1"}');
  });

  it.each([1, true, null, undefined, '\uD800'])('refuses %s in a signed object', (v) => {
    expect(() => canonical({ a: v })).toThrow();
  });
});

describe('signed objects (PROTOCOL.md 2)', () => {
  const key = signingKeyFromSeed(new Uint8Array(32).fill(7));

  it('verifies the object it signed, and nothing else', () => {
    const o = sign('request', { request_id: 'r1', k_min: '5' }, key);
    expect(verify('request', o, key.public)).toBe(true);
    expect(verify('request', { ...o, k_min: '1' }, key.public)).toBe(false);
    expect(verify('request', { ...o, extra: 'x' }, key.public)).toBe(false);
  });

  it('a signature for one type is not valid for another (domain separation)', () => {
    const o = sign('receipt', { request_id: 'r1' }, key);
    expect(verify('result', o, key.public)).toBe(false);
  });

  it('a key from another seed does not verify', () => {
    const o = sign('request', { request_id: 'r1' }, key);
    expect(verify('request', o, signingKeyFromSeed(new Uint8Array(32).fill(8)).public)).toBe(false);
  });
});
