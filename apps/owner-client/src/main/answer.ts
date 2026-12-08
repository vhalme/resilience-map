import { randomUUID } from 'node:crypto';
import {
  createSubmissions,
  fromB64url,
  PARTIES,
  scaleValue,
  verify,
  type Party,
  type Receipt,
  type Request,
} from '@resmap/crypto';
import type { OwnerConfig } from './config.ts';
import type { KeyStore } from './keys.ts';

/**
 * Answering a request (SPEC C8, PROTOCOL.md 4). Here, in the main process: the value is
 * scaled, split into two shares, each share encrypted to its aggregator and signed with the
 * organisation's key, and each submission sent straight to its aggregator. Neither the
 * value nor a share in the clear is sent anywhere, stored, or handed back to the window.
 *
 * Both aggregators must take it: if only one does, A and B would count different
 * contributors and the ministry gets no total (PROTOCOL.md 6). The person is told to send
 * it again; a new answer replaces the old one at both.
 */
export type AnswerResult =
  { ok: true; receipts: Receipt[] } | { ok: false; error: string; receipts: Receipt[] };

const REJECTED: Record<string, string> = {
  late: 'the deadline has passed',
  not_invited: 'your organisation is not among those asked',
  certificate_signature: 'your certificate is not from this statistical office',
  certificate_expired: 'your certificate has expired: enrol again',
  unknown_request: 'it does not know this request yet: try again in a minute',
};

export async function answer(p: {
  request: Request;
  typedValue: string;
  organisation: string;
  keys: KeyStore;
  config: OwnerConfig;
  now: () => Date;
  fetch?: typeof fetch;
}): Promise<AnswerResult> {
  const doFetch = p.fetch ?? fetch;
  let value: bigint;
  try {
    value = scaleValue(p.typedValue.trim(), p.request);
  } catch (err) {
    return { ok: false, error: `Not a valid answer: ${(err as Error).message}.`, receipts: [] };
  }
  const { key, certificate } = await p.keys.load(p.organisation);
  if (!certificate || certificate.owner_kid !== key.kid)
    return { ok: false, error: 'Enrol this computer first.', receipts: [] };

  const submissions = await createSubmissions({
    request: p.request,
    ownerId: p.organisation,
    ownerKey: key,
    certificate,
    value,
    submissionId: randomUUID(),
    submittedAt: p.now().toISOString(),
  });

  const receipts: Receipt[] = [];
  const failed: string[] = [];
  await Promise.all(
    PARTIES.map(async (party: Party) => {
      const s = submissions[party];
      try {
        const res = await doFetch(`${p.config.aggregatorUrls[party]}/v1/submissions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(s),
        });
        const body = (await res.json().catch(() => ({}))) as Receipt & { code?: string };
        if (!res.ok) {
          failed.push(`${party}: ${REJECTED[body.code ?? ''] ?? body.code ?? res.status}`);
          return;
        }
        // A receipt counts only if that aggregator signed it, for this submission
        const genuine =
          body.type === 'receipt' &&
          body.party === party &&
          body.submission_id === s.submission_id &&
          body.request_id === s.request_id &&
          verify('receipt', { ...body }, fromB64url(p.config.list.aggregators[party].sign_pub));
        if (genuine) receipts.push(body);
        else failed.push(`${party}: the receipt does not check out`);
      } catch {
        failed.push(`${party}: could not be reached`);
      }
    }),
  );
  receipts.sort((a, b) => a.party.localeCompare(b.party));
  if (failed.length === 0) return { ok: true, receipts };
  return {
    ok: false,
    receipts,
    error:
      `Not received by both aggregators (${failed.join('; ')}). ` +
      'Send your answer again: until both have it, it cannot count.',
  };
}
