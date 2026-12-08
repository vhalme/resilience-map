import {
  b64url,
  ENROLMENT_CODE,
  fromB64url,
  normaliseEnrolmentCode,
  signEnrolment,
  verify,
  type AggregatorList,
  type Certificate,
} from '@resmap/crypto';
import type { KeyStore } from './keys.ts';

/**
 * Enrolment with aggregator B (PROTOCOL.md 4, 5.3; ADR 0022 decision 3). The person types
 * the code B's operator gave them; the client signs an enrolment with the organisation's
 * key and sends it to B, which certifies the key. The certificate is checked before it is
 * kept: signed by the certification key on the pinned list, for this organisation and
 * this key.
 */
export type EnrolResult = { ok: true; certificate: Certificate } | { ok: false; error: string };

export async function enrol(p: {
  organisation: string;
  typedCode: string;
  keys: KeyStore;
  bUrl: string;
  list: AggregatorList;
  now?: () => Date;
  fetch?: typeof fetch;
}): Promise<EnrolResult> {
  const code = normaliseEnrolmentCode(p.typedCode);
  if (!ENROLMENT_CODE.test(code))
    return { ok: false, error: 'An enrolment code has 32 letters and digits (2-7).' };
  const { key } = await p.keys.load(p.organisation);
  const enrolment = signEnrolment(
    { owner_id: p.organisation, code, requested_at: (p.now ?? (() => new Date()))().toISOString() },
    key,
  );
  let res: Response;
  try {
    res = await (p.fetch ?? fetch)(`${p.bUrl}/v1/enrolments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(enrolment),
    });
  } catch {
    return { ok: false, error: 'Aggregator B could not be reached. Try again later.' };
  }
  if (res.status === 429)
    return { ok: false, error: 'Too many attempts. Wait a few minutes before trying again.' };
  if (!res.ok)
    return {
      ok: false,
      error:
        'B refused the code: it may be mistyped, already used, expired, or issued for another organisation.',
    };
  const certificate = (await res.json()) as Certificate;
  const genuine =
    certificate.type === 'certificate' &&
    certificate.kid === p.list.certification.kid &&
    verify('certificate', { ...certificate }, fromB64url(p.list.certification.pub)) &&
    certificate.owner_id === p.organisation &&
    certificate.owner_pub === b64url(key.public) &&
    certificate.owner_kid === key.kid;
  if (!genuine)
    return { ok: false, error: 'B answered with a certificate that does not check out.' };
  await p.keys.saveCertificate(p.organisation, certificate);
  return { ok: true, certificate };
}
