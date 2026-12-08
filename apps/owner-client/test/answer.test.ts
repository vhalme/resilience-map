import {
  acceptSubmission,
  b64url,
  fromB64url,
  hex,
  signingKeyFromSeed,
  signReceipt,
  toBytes8,
  type Party,
  type Submission,
} from '@resmap/crypto';
import { describe, expect, it } from 'vitest';
import { answer } from '../src/main/answer.ts';
import { config, enrolledKeys, tv } from './support.ts';

// SPEC C8 acceptance: no plaintext value leaves the main process; both receipts verify.
// The aggregators here run the real acceptance checks (PROTOCOL.md 5.4) with the test
// vectors' keys, so they decrypt the shares, which lets the test look for them.

const ORG = 'synthetic:owner-1'; // invited in the vectors
const NOW = new Date('2026-12-10T12:00:00.000Z');

function aggregators(reject: Partial<Record<Party, string>> = {}) {
  const sent: { url: string; body: string }[] = [];
  const shares: bigint[] = [];
  const fetch = async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body as string;
    sent.push({ url: u, body });
    const party: Party = u.startsWith('http://a.test') ? 'A' : 'B';
    if (reject[party]) return Response.json({ code: reject[party] }, { status: 422 });
    const s = JSON.parse(body) as Submission;
    const out = await acceptSubmission(s, {
      party,
      request: tv.request,
      invitation: tv.invitation,
      governmentPub: fromB64url(tv.keys.government.public),
      certificationPub: fromB64url(tv.aggregator_list.certification.pub),
      hpkePrivate: fromB64url(tv.keys.aggregators[party].hpke_private),
      receivedAt: NOW,
    });
    if (!out.ok) return Response.json({ code: out.code }, { status: 422 });
    shares.push(out.share);
    return Response.json(
      signReceipt(
        {
          submission_id: s.submission_id,
          request_id: s.request_id,
          party,
          received_at: NOW.toISOString(),
        },
        signingKeyFromSeed(fromB64url(tv.keys.aggregators[party].sign_seed)),
      ),
    );
  };
  return { fetch: fetch as typeof globalThis.fetch, sent, shares };
}

const run = async (value: string, f: ReturnType<typeof aggregators>, org = ORG) =>
  answer({
    request: tv.request,
    typedValue: value,
    organisation: org,
    keys: await enrolledKeys(org),
    config,
    now: () => NOW,
    fetch: f.fetch,
  });

/** A secret as a whole token, not part of a longer base64url or number */
const contains = (text: string, secret: string) =>
  new RegExp(`(?<![0-9A-Za-z_-])${secret}(?![0-9A-Za-z_-])`).test(text);

describe('answering a request', () => {
  it('sends each aggregator one encrypted share; no value or share in the clear leaves', async () => {
    const f = aggregators();
    const r = await run('1234.567', f);
    expect(r.ok).toBe(true);
    expect(f.sent.map((s) => s.url).sort()).toEqual([
      'http://a.test/v1/submissions',
      'http://b.test/v1/submissions',
    ]);
    // The aggregators really got the two halves of the value
    expect(f.shares).toHaveLength(2);
    expect((f.shares[0]! + f.shares[1]!) % ((1n << 61n) - 1n)).toBe(1234567n);

    const everything = f.sent.map((s) => `${s.url}\n${s.body}`).join('\n');
    const secrets = [
      '1234.567',
      '1234567',
      ...f.shares.flatMap((s) => [s.toString(), hex(toBytes8(s)), b64url(toBytes8(s))]),
    ];
    for (const secret of secrets) expect(contains(everything, secret), secret).toBe(false);
    // control: the search finds a secret that is there
    expect(contains(`{"share":"${f.shares[0]!.toString()}"}`, f.shares[0]!.toString())).toBe(true);
  });

  it('keeps both receipts, each verified against its aggregator’s listed key', async () => {
    const r = await run('80', aggregators());
    expect(r.receipts.map((x) => x.party)).toEqual(['A', 'B']);
  });

  it('says to send again when only one aggregator took it', async () => {
    const r = await run('80', aggregators({ B: 'late' }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/B: the deadline has passed.*Send your answer again/);
    expect(r.receipts.map((x) => x.party)).toEqual(['A']);
  });

  it('refuses a receipt the aggregator did not sign', async () => {
    const f = aggregators();
    const forged = (async (url: string | URL, init?: RequestInit) => {
      const res = await f.fetch(url, init);
      const body = (await res.json()) as Record<string, string>;
      return Response.json({ ...body, received_at: '2020-01-01T00:00:00.000Z' });
    }) as typeof globalThis.fetch;
    const r = await answer({
      request: tv.request,
      typedValue: '80',
      organisation: ORG,
      keys: await enrolledKeys(ORG),
      config,
      now: () => NOW,
      fetch: forged,
    });
    expect(r).toMatchObject({ ok: false, receipts: [] });
  });

  it('sends nothing for an answer the request does not allow', async () => {
    for (const bad of ['1.2345', '100000.001', '-1', 'twelve']) {
      const f = aggregators();
      expect((await run(bad, f)).ok).toBe(false);
      expect(f.sent).toEqual([]);
    }
  });
});
