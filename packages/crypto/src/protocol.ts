import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { canonical } from './canonical.ts';
import { b64url, fromB64url, utf8 } from './encoding.ts';
import { fromBytes8, mod, P, parseUint, split, sum, toBytes8 } from './field.ts';
import { open, seal } from './hpke.ts';
import { sign, verify, type SigningKey } from './sign.ts';

/**
 * The aggregation protocol, version 1 (docs/PROTOCOL.md). Pure functions over messages;
 * storage, transport and clocks belong to the services that use them.
 */

export type Party = 'A' | 'B';
export const PARTIES: readonly Party[] = ['A', 'B'];

export interface Request {
  type: 'request';
  v: '1';
  request_id: string;
  question: string;
  field: string;
  unit: string;
  scale: string;
  max_value: string;
  k_min: string;
  legal_basis: string;
  target_group: string;
  issued_at: string;
  deadline: string;
  issuer: { organisation: string; kid: string };
  aggregators: Record<Party, { hpke_pub: string; hpke_kid: string }>;
  signature: string;
}

export interface Invitation {
  type: 'invitation';
  v: '1';
  request_id: string;
  owner_ids: string[];
  kid: string;
  signature: string;
}

export interface Certificate {
  type: 'certificate';
  v: '1';
  owner_id: string;
  owner_pub: string;
  owner_kid: string;
  valid_from: string;
  valid_until: string;
  kid: string;
  signature: string;
}

export interface Submission {
  type: 'submission';
  v: '1';
  submission_id: string;
  request_id: string;
  owner_id: string;
  party: Party;
  enc: string;
  ct: string;
  submitted_at: string;
  certificate: Certificate;
  signature: string;
}

export interface Receipt {
  type: 'receipt';
  v: '1';
  submission_id: string;
  request_id: string;
  party: Party;
  received_at: string;
  kid: string;
  signature: string;
}

export interface Result {
  type: 'result';
  v: '1';
  request_id: string;
  party: Party;
  sum: string;
  count: string;
  owners_mac: string;
  computed_at: string;
  kid: string;
  signature: string;
}

type Unsigned<T> = Omit<T, 'type' | 'v' | 'signature'>;

const OWNER_ID = /^[a-z0-9][a-z0-9:._-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Contributors a request may have at most (PROTOCOL.md 1) */
export const MAX_CONTRIBUTORS = 10_000n;

// ---- Requests and invitations (API) -------------------------------------------------

/** Signs a request after checking its numbers cannot overflow the field. */
export function signRequest(r: Unsigned<Request>, government: SigningKey): Request {
  const scale = parseUint(r.scale);
  if (!/^10*$/.test(r.scale)) throw new Error('scale must be a power of ten');
  if (MAX_CONTRIBUTORS * parseUint(r.max_value) * scale >= P)
    throw new Error('max_value x scale too large for the field');
  if (parseUint(r.k_min) < 1n) throw new Error('k_min must be at least 1');
  if (!UUID.test(r.request_id)) throw new Error('request_id must be a UUID');
  if (r.issuer.kid !== government.kid) throw new Error('issuer kid is not the signing key');
  return sign<Omit<Request, 'signature'>>('request', { type: 'request', v: '1', ...r }, government);
}

/** What the owner client checks before showing a request (SPEC C4 acceptance). */
export const verifyRequest = (r: Request, governmentPub: Uint8Array): boolean =>
  r.type === 'request' && r.v === '1' && verify('request', { ...r }, governmentPub);

export function signInvitation(
  requestId: string,
  ownerIds: string[],
  government: SigningKey,
): Invitation {
  for (const id of ownerIds) if (!OWNER_ID.test(id)) throw new Error(`bad owner id: ${id}`);
  return sign<Omit<Invitation, 'signature'>>(
    'invitation',
    {
      type: 'invitation',
      v: '1',
      request_id: requestId,
      owner_ids: [...ownerIds].sort(),
      kid: government.kid,
    },
    government,
  );
}

// ---- Certificates (aggregator B) ----------------------------------------------------

export function certify(
  c: {
    owner_id: string;
    owner_pub: Uint8Array;
    owner_kid: string;
    valid_from: string;
    valid_until: string;
  },
  certification: SigningKey,
): Certificate {
  if (!OWNER_ID.test(c.owner_id)) throw new Error(`bad owner id: ${c.owner_id}`);
  return sign<Omit<Certificate, 'signature'>>(
    'certificate',
    {
      type: 'certificate',
      v: '1',
      owner_id: c.owner_id,
      owner_pub: b64url(c.owner_pub),
      owner_kid: c.owner_kid,
      valid_from: c.valid_from,
      valid_until: c.valid_until,
      kid: certification.kid,
    },
    certification,
  );
}

// ---- Submissions (owner client) -----------------------------------------------------

export const SHARE_INFO = utf8('resmap/v1/share');

/** HPKE associated data: binds a share to its request, owner, party and submission */
export const shareAad = (s: {
  request_id: string;
  owner_id: string;
  party: Party;
  submission_id: string;
}) =>
  utf8(
    `resmap/v1/share\n${canonical({
      request_id: s.request_id,
      owner_id: s.owner_id,
      party: s.party,
      submission_id: s.submission_id,
    })}`,
  );

/** Scales a decimal value the way the request says, refusing what it does not allow. */
export function scaleValue(value: string, request: Pick<Request, 'scale' | 'max_value'>): bigint {
  const m = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value);
  if (!m) throw new Error('value must be a non-negative decimal');
  const digits = request.scale.length - 1;
  const frac = (m[2] ?? '').padEnd(digits, '0');
  if (frac.length > digits && /[^0]/.test(frac.slice(digits)))
    throw new Error(`value has more than ${digits} decimals`);
  const x = BigInt(m[1]!) * parseUint(request.scale) + BigInt(frac.slice(0, digits) || '0');
  if (x > parseUint(request.max_value) * parseUint(request.scale))
    throw new Error('value above the request’s maximum');
  return x;
}

/**
 * Splits an owner's scaled value and builds one signed submission per aggregator.
 * `fixed` pins the randomness (share and HPKE ephemeral keys): test vectors only.
 */
export async function createSubmissions(p: {
  request: Request;
  ownerId: string;
  ownerKey: SigningKey;
  certificate: Certificate;
  value: bigint;
  submissionId: string;
  submittedAt: string;
  randomBytes?: (n: number) => Uint8Array;
  fixed?: { shareA: bigint; ephemeralIkm: Record<Party, Uint8Array> };
}): Promise<Record<Party, Submission>> {
  const rng = p.randomBytes ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const shares = split(p.value, rng, p.fixed?.shareA);
  const out = {} as Record<Party, Submission>;
  for (const party of PARTIES) {
    const header = {
      request_id: p.request.request_id,
      owner_id: p.ownerId,
      party,
      submission_id: p.submissionId,
    };
    const { enc, ct } = await seal({
      recipientPublic: fromB64url(p.request.aggregators[party].hpke_pub),
      info: SHARE_INFO,
      aad: shareAad(header),
      plaintext: toBytes8(shares[party]),
      ...(p.fixed ? { ephemeralIkm: p.fixed.ephemeralIkm[party] } : {}),
    });
    out[party] = sign<Omit<Submission, 'signature'>>(
      'submission',
      {
        type: 'submission',
        v: '1',
        ...header,
        enc: b64url(enc),
        ct: b64url(ct),
        submitted_at: p.submittedAt,
        certificate: p.certificate,
      },
      p.ownerKey,
    );
  }
  return out;
}

// ---- Accepting a submission (aggregators) -------------------------------------------

export type RejectCode =
  | 'unknown_request'
  | 'wrong_party'
  | 'late'
  | 'certificate_signature'
  | 'certificate_mismatch'
  | 'certificate_expired'
  | 'not_invited'
  | 'submission_signature'
  | 'decrypt_failed'
  | 'share_out_of_range';

export type Accepted =
  | { ok: true; ownerId: string; submissionId: string; share: bigint }
  | { ok: false; code: RejectCode };

/**
 * An aggregator's checks on one submission, in the order PROTOCOL.md 5 gives. The first
 * failure decides the code, so both implementations report the same one.
 */
export async function acceptSubmission(
  s: Submission,
  ctx: {
    party: Party;
    /** verified request and invitation for this request id, if known */
    request?: Request;
    invitation?: Invitation;
    governmentPub: Uint8Array;
    certificationPub: Uint8Array;
    hpkePrivate: Uint8Array;
    receivedAt: Date;
  },
): Promise<Accepted> {
  const no = (code: RejectCode): Accepted => ({ ok: false, code });
  const { request, invitation } = ctx;
  if (
    !request ||
    !invitation ||
    request.request_id !== s.request_id ||
    invitation.request_id !== s.request_id ||
    !verifyRequest(request, ctx.governmentPub) ||
    !verify('invitation', { ...invitation }, ctx.governmentPub)
  )
    return no('unknown_request');
  if (s.party !== ctx.party) return no('wrong_party');
  if (ctx.receivedAt.getTime() >= Date.parse(request.deadline)) return no('late');
  const c = s.certificate;
  if (!c || !verify('certificate', { ...c }, ctx.certificationPub))
    return no('certificate_signature');
  if (c.owner_id !== s.owner_id) return no('certificate_mismatch');
  const at = Date.parse(s.submitted_at);
  if (!(at >= Date.parse(c.valid_from) && at <= Date.parse(c.valid_until)))
    return no('certificate_expired');
  if (!invitation.owner_ids.includes(s.owner_id)) return no('not_invited');
  let ownerPub: Uint8Array;
  try {
    ownerPub = fromB64url(c.owner_pub);
  } catch {
    return no('submission_signature');
  }
  if (!verify('submission', { ...s }, ownerPub)) return no('submission_signature');
  let plain: Uint8Array;
  try {
    plain = await open({
      recipientPrivate: ctx.hpkePrivate,
      enc: fromB64url(s.enc),
      info: SHARE_INFO,
      aad: shareAad(s),
      ct: fromB64url(s.ct),
    });
  } catch {
    return no('decrypt_failed');
  }
  if (plain.length !== 8) return no('decrypt_failed');
  const share = fromBytes8(plain);
  if (share >= P) return no('share_out_of_range');
  return { ok: true, ownerId: s.owner_id, submissionId: s.submission_id, share };
}

export function signReceipt(
  r: { submission_id: string; request_id: string; party: Party; received_at: string },
  key: SigningKey,
): Receipt {
  return sign<Omit<Receipt, 'signature'>>(
    'receipt',
    { type: 'receipt', v: '1', ...r, kid: key.kid },
    key,
  );
}

// ---- Results (aggregators) ----------------------------------------------------------

/**
 * Keyed fingerprint of the counted contributors (PROTOCOL.md 4, ADR 0005 decision 4).
 * Only A and B hold the key, so the API can compare fingerprints but not test guesses.
 */
export function ownersMac(
  kAB: Uint8Array,
  requestId: string,
  counted: { ownerId: string; submissionId: string }[],
): string {
  const lines = counted.map((c) => `${c.ownerId} ${c.submissionId}`).sort();
  return b64url(hmac(sha256, kAB, utf8(`resmap/v1/owners\n${requestId}\n${lines.join('\n')}`)));
}

/** Sums the latest share per owner and signs the result. */
export function makeResult(p: {
  requestId: string;
  party: Party;
  latest: { ownerId: string; submissionId: string; share: bigint }[];
  kAB: Uint8Array;
  computedAt: string;
  key: SigningKey;
}): Result {
  const owners = new Set(p.latest.map((l) => l.ownerId));
  if (owners.size !== p.latest.length) throw new Error('more than one share per owner');
  return sign<Omit<Result, 'signature'>>(
    'result',
    {
      type: 'result',
      v: '1',
      request_id: p.requestId,
      party: p.party,
      sum: sum(p.latest.map((l) => l.share)).toString(),
      count: String(p.latest.length),
      owners_mac: ownersMac(p.kAB, p.requestId, p.latest),
      computed_at: p.computedAt,
      kid: p.key.kid,
    },
    p.key,
  );
}

// ---- Combination (API) --------------------------------------------------------------

export type Combined =
  | { status: 'ok'; total: bigint; value: string; count: number }
  | { status: 'suppressed'; count: number }
  | { status: 'inconsistent' | 'rejected' | 'invalid'; reason: string };

/** Total over scale as an exact decimal string (scale is a power of ten). */
export function unscale(total: bigint, scale: string): string {
  const digits = scale.length - 1;
  if (digits === 0) return total.toString();
  const s = total.toString().padStart(digits + 1, '0');
  const int = s.slice(0, -digits);
  const frac = s.slice(-digits).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/** PROTOCOL.md 6: combines A's and B's results, or says why it may not. */
export function combine(p: {
  request: Request;
  results: Record<Party, Result>;
  resultPubs: Record<Party, Uint8Array>;
}): Combined {
  const { A, B } = p.results;
  for (const party of PARTIES) {
    const r = p.results[party];
    if (r.party !== party || r.request_id !== p.request.request_id)
      return { status: 'invalid', reason: `result ${party} is for another party or request` };
    if (!verify('result', { ...r }, p.resultPubs[party]))
      return { status: 'invalid', reason: `result ${party} signature` };
  }
  if (A.count !== B.count || A.owners_mac !== B.owners_mac)
    return { status: 'inconsistent', reason: 'A and B counted different contributors' };
  const count = Number(parseUint(A.count));
  if (BigInt(count) < parseUint(p.request.k_min)) return { status: 'suppressed', count };
  const total = mod(parseUint(A.sum) + parseUint(B.sum));
  if (total > BigInt(count) * parseUint(p.request.max_value) * parseUint(p.request.scale))
    return { status: 'rejected', reason: 'total above count x max: an input was out of range' };
  return { status: 'ok', total, value: unscale(total, p.request.scale), count };
}
