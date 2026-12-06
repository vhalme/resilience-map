import { sha256 } from '@noble/hashes/sha2.js';
import { b64url, hex, utf8 } from './encoding.ts';
import { P, toBytes8 } from './field.ts';
import { hpkeKeyPairFromIkm, seal } from './hpke.ts';
import {
  acceptSubmission,
  certify,
  combine,
  createSubmissions,
  makeResult,
  scaleValue,
  shareAad,
  SHARE_INFO,
  signInvitation,
  signRequest,
  type Party,
  type Request,
  type Result,
  type Submission,
} from './protocol.ts';
import { sign, signingKeyFromSeed } from './sign.ts';

/**
 * Builds protocol/test-vectors/v1.json (PROTOCOL.md 7). Every key and every random choice
 * is derived from a fixed label, so the file is the same on every run: CI regenerates it
 * and fails if it differs. Seeds are public: test keys only.
 */
const seed = (label: string) => sha256(utf8(`resmap/v1/test-vector/${label}`));
const uuid = (label: string) => {
  const h = hex(seed(`uuid/${label}`));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const shareFor = (label: string) => BigInt(`0x${hex(seed(`share/${label}`)).slice(0, 16)}`) % P;

const OWNERS = [
  { id: 'synthetic:owner-1', value: '1250.5' },
  { id: 'synthetic:owner-2', value: '80' },
  { id: 'synthetic:owner-3', value: '0' },
  { id: 'synthetic:owner-4', value: '99999.999' },
  { id: 'synthetic:owner-5', value: '412.25' },
  { id: 'synthetic:owner-6', value: '7' }, // invited, does not answer
];
const ANSWERING = 5;
/** Owner 2 answers twice; only its second answer (this value) counts. */
const UPDATED = { id: 'synthetic:owner-2', value: '95' };

export async function buildVectors() {
  const government = signingKeyFromSeed(seed('government'));
  const certification = signingKeyFromSeed(seed('certification-B'));
  const outsider = signingKeyFromSeed(seed('api-pretending-to-certify'));
  const hpke = {
    A: await hpkeKeyPairFromIkm(seed('hpke-A')),
    B: await hpkeKeyPairFromIkm(seed('hpke-B')),
  };
  const signing = { A: signingKeyFromSeed(seed('sign-A')), B: signingKeyFromSeed(seed('sign-B')) };
  const kAB = seed('k-AB');

  const request = signRequest(
    {
      request_id: uuid('request'),
      question: 'Gallium held in stock at your German sites',
      field: 'stock',
      unit: 'kg',
      scale: '1000',
      max_value: '100000',
      k_min: '5',
      legal_basis: 'voluntary',
      target_group: 'group:DE:gallium:semiconductors',
      issued_at: '2026-12-06T09:00:00.000Z',
      deadline: '2026-12-20T00:00:00.000Z',
      issuer: { organisation: 'Demo economy ministry (synthetic)', kid: government.kid },
      aggregators: {
        A: {
          hpke_pub: b64url(hpke.A.public),
          hpke_kid: b64url(sha256(hpke.A.public).slice(0, 16)),
        },
        B: {
          hpke_pub: b64url(hpke.B.public),
          hpke_kid: b64url(sha256(hpke.B.public).slice(0, 16)),
        },
      },
    },
    government,
  );
  const invitation = signInvitation(
    request.request_id,
    OWNERS.map((o) => o.id),
    government,
  );

  const ownerKeys = new Map(OWNERS.map((o) => [o.id, signingKeyFromSeed(seed(`owner/${o.id}`))]));
  const certificate = (id: string, by = certification, until = '2027-12-31T23:59:59.999Z') =>
    certify(
      {
        owner_id: id,
        owner_pub: ownerKeys.get(id)!.public,
        owner_kid: ownerKeys.get(id)!.kid,
        valid_from: '2026-01-01T00:00:00.000Z',
        valid_until: until,
      },
      by,
    );

  const submit = (id: string, value: string, label: string, submittedAt: string) =>
    createSubmissions({
      request,
      ownerId: id,
      ownerKey: ownerKeys.get(id)!,
      certificate: certificate(id),
      value: scaleValue(value, request),
      submissionId: uuid(`submission/${label}`),
      submittedAt,
      fixed: {
        shareA: shareFor(label),
        ephemeralIkm: { A: seed(`eph/${label}/A`), B: seed(`eph/${label}/B`) },
      },
    });

  // Positive case: in arrival order, including owner 2's first and updated answer
  const received = '2026-12-10T12:00:00.000Z';
  const sequence: { label: string; id: string; value: string }[] = [
    ...OWNERS.slice(0, ANSWERING).map((o) => ({ label: o.id, id: o.id, value: o.value })),
    { label: `${UPDATED.id}/update`, id: UPDATED.id, value: UPDATED.value },
  ];
  const submissions: {
    label: string;
    owner_id: string;
    value: string;
    scaled: string;
    A: Submission;
    B: Submission;
  }[] = [];
  for (const [i, s] of sequence.entries()) {
    const at = `2026-12-10T1${i}:00:00.000Z`;
    const pair = await submit(s.id, s.value, s.label, at);
    submissions.push({
      label: s.label,
      owner_id: s.id,
      value: s.value,
      scaled: scaleValue(s.value, request).toString(),
      ...pair,
    });
  }

  // What each aggregator ends with, recomputed through the same code the aggregators use
  const ctx = (party: Party, receivedAt: string) => ({
    party,
    request,
    invitation,
    governmentPub: government.public,
    certificationPub: certification.public,
    hpkePrivate: hpke[party].private,
    receivedAt: new Date(receivedAt),
  });
  const results = {} as Record<Party, Result>;
  const expectedShares: Record<Party, { label: string; share: string }[]> = { A: [], B: [] };
  for (const party of ['A', 'B'] as const) {
    const latest = new Map<string, { ownerId: string; submissionId: string; share: bigint }>();
    for (const s of submissions) {
      const a = await acceptSubmission(s[party], ctx(party, received));
      if (!a.ok) throw new Error(`vector submission rejected: ${s.label} ${party} ${a.code}`);
      expectedShares[party].push({ label: s.label, share: a.share.toString() });
      latest.set(a.ownerId, a); // a later submission replaces an earlier one
    }
    results[party] = makeResult({
      requestId: request.request_id,
      party,
      latest: [...latest.values()],
      kAB,
      computedAt: '2026-12-20T00:05:00.000Z',
      key: signing[party],
    });
  }
  const combined = combine({
    request,
    results,
    resultPubs: { A: signing.A.public, B: signing.B.public },
  });
  if (combined.status !== 'ok') throw new Error(`vector combination failed: ${combined.status}`);

  // Negative cases: each must be refused with exactly this code (PROTOCOL.md 5)
  const o1 = submissions[0]!;
  const id1 = o1.owner_id;
  const reSign = (s: Submission, changes: Partial<Submission>, key = ownerKeys.get(id1)!) =>
    sign<Submission>('submission', { ...s, ...changes }, key);
  const outOfRange = async (): Promise<Submission> => {
    const header = {
      request_id: request.request_id,
      owner_id: id1,
      party: 'A' as const,
      submission_id: uuid('submission/out-of-range'),
    };
    const { enc, ct } = await seal({
      recipientPublic: hpke.A.public,
      info: SHARE_INFO,
      aad: shareAad(header),
      plaintext: toBytes8(P), // p itself is not a field element
      ephemeralIkm: seed('eph/out-of-range'),
    });
    return reSign(o1.A, { ...header, enc: b64url(enc), ct: b64url(ct) });
  };
  const notInvited = 'synthetic:not-invited';
  ownerKeys.set(notInvited, signingKeyFromSeed(seed(`owner/${notInvited}`)));
  const negative: {
    name: string;
    party: Party;
    received_at: string;
    submission: Submission;
    expected: string;
  }[] = [
    {
      name: 'submission for an unknown request',
      party: 'A',
      received_at: received,
      submission: reSign(o1.A, { request_id: uuid('other-request') }),
      expected: 'unknown_request',
    },
    {
      name: 'B’s submission sent to A',
      party: 'A',
      received_at: received,
      submission: o1.B,
      expected: 'wrong_party',
    },
    {
      name: 'received after the deadline',
      party: 'A',
      received_at: '2026-12-20T00:00:00.000Z',
      submission: o1.A,
      expected: 'late',
    },
    {
      name: 'certificate issued by the API, not by B (fake contributor)',
      party: 'A',
      received_at: received,
      submission: reSign(o1.A, { certificate: certificate(id1, outsider) }),
      expected: 'certificate_signature',
    },
    {
      name: 'another owner’s certificate',
      party: 'A',
      received_at: received,
      submission: reSign(o1.A, { certificate: certificate('synthetic:owner-3') }),
      expected: 'certificate_mismatch',
    },
    {
      name: 'submitted after the certificate expired',
      party: 'A',
      received_at: received,
      submission: reSign(o1.A, {
        certificate: certificate(id1, certification, '2026-12-01T00:00:00.000Z'),
      }),
      expected: 'certificate_expired',
    },
    {
      name: 'certified owner not invited',
      party: 'A',
      received_at: received,
      submission: reSign(
        o1.A,
        { owner_id: notInvited, certificate: certificate(notInvited) },
        ownerKeys.get(notInvited),
      ),
      expected: 'not_invited',
    },
    {
      name: 'altered after signing',
      party: 'A',
      received_at: received,
      submission: { ...o1.A, submitted_at: '2026-12-11T00:00:00.000Z' },
      expected: 'submission_signature',
    },
    {
      name: 'share moved to another submission id (replay)',
      party: 'A',
      received_at: received,
      submission: reSign(o1.A, { submission_id: uuid('submission/replayed') }),
      expected: 'decrypt_failed',
    },
    {
      name: 'ciphertext altered, then re-signed',
      party: 'A',
      received_at: received,
      submission: reSign(o1.A, { ct: b64url(flipFirst(o1.A.ct)) }),
      expected: 'decrypt_failed',
    },
    {
      name: 'share not in the field',
      party: 'A',
      received_at: received,
      submission: await outOfRange(),
      expected: 'share_out_of_range',
    },
  ];

  return {
    _about:
      'Aggregation protocol v1 test vectors (docs/PROTOCOL.md). Generated by `pnpm --filter @resmap/crypto vectors`; do not edit. All keys are test keys derived from public labels.',
    protocol: 'resmap/v1',
    p: P.toString(),
    hpke_suite: {
      mode: 'base',
      kem: '0x0020',
      kdf: '0x0001',
      aead: '0x0003',
      info: 'resmap/v1/share',
    },
    keys: {
      government: {
        seed: b64url(seed('government')),
        public: b64url(government.public),
        kid: government.kid,
      },
      certification: {
        seed: b64url(seed('certification-B')),
        public: b64url(certification.public),
        kid: certification.kid,
      },
      aggregators: {
        A: {
          hpke_private: b64url(hpke.A.private),
          hpke_public: b64url(hpke.A.public),
          sign_seed: b64url(seed('sign-A')),
          sign_public: b64url(signing.A.public),
        },
        B: {
          hpke_private: b64url(hpke.B.private),
          hpke_public: b64url(hpke.B.public),
          sign_seed: b64url(seed('sign-B')),
          sign_public: b64url(signing.B.public),
        },
      },
      k_ab: b64url(kAB),
    },
    request,
    invitation,
    submissions: submissions.map((s) => ({ ...s, received_at: received })),
    expected: {
      shares: expectedShares,
      results,
      combined: { ...combined, total: combined.total.toString() },
    },
    negative,
  };
}

function flipFirst(b64: string): Uint8Array {
  const bytes = new Uint8Array(Buffer.from(b64, 'base64url'));
  bytes[0] = bytes[0]! ^ 1;
  return bytes;
}

export type Vectors = Awaited<ReturnType<typeof buildVectors>>;
export type { Request };
