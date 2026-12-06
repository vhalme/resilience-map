import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromB64url } from '../src/encoding.ts';
import { mod, P } from '../src/field.ts';
import {
  acceptSubmission,
  combine,
  makeResult,
  scaleValue,
  signRequest,
  unscale,
  verifyRequest,
  type Invitation,
  type Party,
  type Request,
  type Result,
  type Submission,
} from '../src/protocol.ts';
import { sign, signingKeyFromSeed } from '../src/sign.ts';
import { buildVectors } from '../src/vectors.ts';

// SPEC C4 acceptance: the shared test vectors, k suppression and the A/B contributor-set
// check (including mismatches), and the owner client refusing altered requests.

const file = readFileSync(
  new URL('../../../protocol/test-vectors/v1.json', import.meta.url),
  'utf8',
);
const tv = JSON.parse(file) as {
  keys: {
    government: { seed: string; public: string };
    certification: { public: string };
    aggregators: Record<Party, { hpke_private: string; sign_seed: string; sign_public: string }>;
    k_ab: string;
  };
  request: Request;
  invitation: Invitation;
  submissions: ({ label: string; owner_id: string; received_at: string } & Record<
    Party,
    Submission
  >)[];
  expected: {
    shares: Record<Party, { label: string; share: string }[]>;
    results: Record<Party, Result>;
    combined: { status: string; total: string; value: string; count: number };
  };
  negative: {
    name: string;
    party: Party;
    received_at: string;
    submission: Submission;
    expected: string;
  }[];
};

const ctx = (party: Party, receivedAt: string) => ({
  party,
  request: tv.request,
  invitation: tv.invitation,
  governmentPub: fromB64url(tv.keys.government.public),
  certificationPub: fromB64url(tv.keys.certification.public),
  hpkePrivate: fromB64url(tv.keys.aggregators[party].hpke_private),
  receivedAt: new Date(receivedAt),
});
const pubs = {
  A: fromB64url(tv.keys.aggregators.A.sign_public),
  B: fromB64url(tv.keys.aggregators.B.sign_public),
};

describe('test vectors (PROTOCOL.md 7)', () => {
  it('the committed file is exactly what the code generates', async () => {
    expect(`${JSON.stringify(await buildVectors(), null, 2)}\n`).toBe(file);
  });

  it.each(['A', 'B'] as const)('aggregator %s decrypts every share as expected', async (party) => {
    const got = [];
    for (const s of tv.submissions) {
      const a = await acceptSubmission(s[party], ctx(party, s.received_at));
      expect(a.ok).toBe(true);
      if (a.ok) got.push({ label: s.label, share: a.share.toString() });
    }
    expect(got).toEqual(tv.expected.shares[party]);
  });

  it.each(['A', 'B'] as const)(
    'aggregator %s reproduces its signed result exactly',
    async (party) => {
      const latest = new Map<string, { ownerId: string; submissionId: string; share: bigint }>();
      for (const s of tv.submissions) {
        const a = await acceptSubmission(s[party], ctx(party, s.received_at));
        if (a.ok) latest.set(a.ownerId, a);
      }
      const r = makeResult({
        requestId: tv.request.request_id,
        party,
        latest: [...latest.values()],
        kAB: fromB64url(tv.keys.k_ab),
        computedAt: tv.expected.results[party].computed_at,
        key: signingKeyFromSeed(fromB64url(tv.keys.aggregators[party].sign_seed)),
      });
      expect(r).toEqual(tv.expected.results[party]);
    },
  );

  it('either share alone differs from the value; together they give it', () => {
    for (const [i, s] of tv.submissions.entries()) {
      const a = BigInt(tv.expected.shares.A[i]!.share);
      const b = BigInt(tv.expected.shares.B[i]!.share);
      const x = scaleValue((s as unknown as { value: string }).value, tv.request);
      expect(mod(a + b)).toBe(x);
      if (x > 0n) expect([a, b]).not.toContain(x);
    }
  });

  it('combines to the expected total', () => {
    const c = combine({ request: tv.request, results: tv.expected.results, resultPubs: pubs });
    expect({ ...c, total: c.status === 'ok' ? c.total.toString() : undefined }).toEqual(
      tv.expected.combined,
    );
  });

  it.each(tv.negative.map((n) => [n.name, n] as const))('refuses: %s', async (_, n) => {
    const a = await acceptSubmission(n.submission, ctx(n.party, n.received_at));
    expect(a).toEqual({ ok: false, code: n.expected });
  });
});

describe('combination (PROTOCOL.md 6)', () => {
  const government = signingKeyFromSeed(fromB64url(tv.keys.government.seed));
  const key = (party: Party) =>
    signingKeyFromSeed(fromB64url(tv.keys.aggregators[party].sign_seed));
  const result = (party: Party, changes: Partial<Result>) =>
    sign<Result>('result', { ...tv.expected.results[party], ...changes }, key(party));
  const withK = (k: string) => {
    const { type: _t, v: _v, signature: _s, ...rest } = tv.request;
    return signRequest({ ...rest, k_min: k }, government);
  };

  it('suppresses below k and releases nothing about the total', () => {
    const c = combine({ request: withK('6'), results: tv.expected.results, resultPubs: pubs });
    expect(c).toEqual({ status: 'suppressed', count: 5 });
  });

  it('refuses when A and B counted different versions of an answer', () => {
    // B missed owner 2's update: same count, different fingerprint
    const c = combine({
      request: tv.request,
      results: {
        A: tv.expected.results.A,
        B: result('B', { owners_mac: tv.expected.results.A.owners_mac.replace(/^./, 'x') }),
      },
      resultPubs: pubs,
    });
    expect(c.status).toBe('inconsistent');
  });

  it('refuses when A and B counted a different number of owners', () => {
    const c = combine({
      request: tv.request,
      results: { A: tv.expected.results.A, B: result('B', { count: '4' }) },
      resultPubs: pubs,
    });
    expect(c.status).toBe('inconsistent');
  });

  it('rejects a total above count x max (an out-of-range input)', () => {
    const sum = mod(BigInt(tv.expected.results.B.sum) + P / 2n).toString();
    const c = combine({
      request: tv.request,
      results: { A: tv.expected.results.A, B: result('B', { sum }) },
      resultPubs: pubs,
    });
    expect(c.status).toBe('rejected');
  });

  it('refuses a result not signed by its aggregator', () => {
    const forged = sign<Result>('result', { ...tv.expected.results.B, sum: '1' }, key('A'));
    const c = combine({
      request: tv.request,
      results: { A: tv.expected.results.A, B: forged },
      resultPubs: pubs,
    });
    expect(c).toMatchObject({ status: 'invalid' });
  });

  it('refuses results swapped between parties', () => {
    const c = combine({
      request: tv.request,
      results: { A: tv.expected.results.B, B: tv.expected.results.A },
      resultPubs: pubs,
    });
    expect(c.status).toBe('invalid');
  });
});

describe('requests (owner client checks, SPEC C4)', () => {
  const pub = fromB64url(tv.keys.government.public);
  const government = signingKeyFromSeed(fromB64url(tv.keys.government.seed));

  it('accepts the signed request', () => expect(verifyRequest(tv.request, pub)).toBe(true));

  it.each([
    ['a lower k', { k_min: '1' }],
    ['another legal basis', { legal_basis: 'IMERA Art. 27 (emergency)' }],
    [
      'another aggregator key',
      { aggregators: { ...tv.request.aggregators, B: tv.request.aggregators.A } },
    ],
  ])('refuses a request altered to %s', (_, changes) => {
    expect(verifyRequest({ ...tv.request, ...changes }, pub)).toBe(false);
  });

  it('refuses a request signed by another key', () => {
    const other = signingKeyFromSeed(new Uint8Array(32).fill(1));
    const { type: _t, v: _v, signature: _s, ...rest } = tv.request;
    const r = signRequest({ ...rest, issuer: { ...rest.issuer, kid: other.kid } }, other);
    expect(verifyRequest(r, pub)).toBe(false);
  });

  it('will not sign a request whose numbers could wrap the field', () => {
    const { type: _t, v: _v, signature: _s, ...rest } = tv.request;
    expect(() => signRequest({ ...rest, max_value: '1000000000000' }, government)).toThrow(
      /too large/,
    );
    expect(() => signRequest({ ...rest, scale: '250' }, government)).toThrow(/power of ten/);
  });
});

describe('values and decimals', () => {
  const r = { scale: '1000', max_value: '100000' };
  it.each([
    ['1250.5', 1250500n],
    ['0', 0n],
    ['100000', 100000000n],
    ['0.001', 1n],
    ['2.500', 2500n],
  ])('scales %s', (v, x) => expect(scaleValue(v, r)).toBe(x));
  it.each(['-1', '1e3', '0.0001', '100000.001', ' 1', ''])('refuses %j', (v) =>
    expect(() => scaleValue(v, r)).toThrow(),
  );
  it('unscales to an exact decimal', () => {
    expect(unscale(101757749n, '1000')).toBe('101757.749');
    expect(unscale(2500n, '1000')).toBe('2.5');
    expect(unscale(5n, '1000')).toBe('0.005');
    expect(unscale(7n, '1')).toBe('7');
  });
});
