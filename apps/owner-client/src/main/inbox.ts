import { checkRequestForOwner, type Request, type RequestCode } from '@resmap/crypto';
import { z } from 'zod';
import type { InboxItem } from '../shared/api.ts';
import type { OwnerConfig } from './config.ts';

/**
 * The inbox (SPEC C8, ADR 0022 decision 1). The API is only the mailbox: every request is
 * checked here, against the keys this app pins, before it is shown as answerable
 * (PROTOCOL.md 5.1): signed by a ministry this organisation answers, naming exactly the
 * listed aggregators. A request that fails is shown as refused, with the reason, and the
 * answer function will not take it.
 */

const str = z.string().min(1).max(2000);
const b64 = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(256);
const listed = z.strictObject({ hpke_pub: b64, hpke_kid: b64 });

/** Shape only; whether it is genuine is the signature's business */
export const RequestSchema = z.strictObject({
  type: z.literal('request'),
  v: z.literal('1'),
  request_id: z.string().regex(/^[0-9a-f-]{36}$/),
  question: str,
  field: str,
  unit: str,
  scale: str,
  max_value: str,
  k_min: str,
  legal_basis: str,
  target_group: str,
  issued_at: str,
  deadline: str,
  issuer: z.strictObject({ organisation: str, kid: b64 }),
  aggregators: z.strictObject({ A: listed, B: listed }),
  signature: b64,
}) satisfies z.ZodType<Request>;

const InboxResponse = z.object({
  organisation: z.string(),
  items: z.array(z.object({ request: z.unknown() })),
});

const REASONS: Record<RequestCode | 'malformed', string> = {
  request_signature:
    'Not signed by a ministry this app answers, or changed after signing. Do not answer it.',
  unlisted_aggregator:
    'It names aggregators other than the ones this app trusts: your figure could be read. Do not answer it.',
  invitation_signature: 'The invitation does not check out.',
  malformed: 'Not a request this app understands.',
};

export interface CheckedRequest {
  item: InboxItem;
  /** Present only for requests that passed every check */
  request: Request | null;
}

export async function fetchInbox(p: {
  config: OwnerConfig;
  accessToken: string;
  now: Date;
  fetch?: typeof fetch;
}): Promise<CheckedRequest[]> {
  const res = await (p.fetch ?? fetch)(`${p.config.apiUrl}/api/owner/requests`, {
    headers: { authorization: `Bearer ${p.accessToken}` },
  });
  if (!res.ok) throw new Error(`The ministry's server answered ${res.status}.`);
  const body = InboxResponse.parse(await res.json());
  return body.items.map((i) => check(i.request, p.config, p.now));
}

export function check(raw: unknown, config: OwnerConfig, now: Date): CheckedRequest {
  const shape = RequestSchema.safeParse(raw);
  if (!shape.success) {
    const id = (raw as { request_id?: unknown })?.request_id;
    return {
      request: null,
      item: refusedItem(typeof id === 'string' ? id : 'unknown', 'malformed'),
    };
  }
  const r = shape.data;
  const government = config.governmentPubs.get(r.issuer.kid);
  const result = government
    ? checkRequestForOwner(r, government.pub, config.list)
    : ({ ok: false, code: 'request_signature' } as const);
  const decimals = r.scale.length - 1;
  const item: InboxItem = {
    requestId: r.request_id,
    question: r.question,
    unit: r.unit,
    maxValue: r.max_value,
    decimals,
    kMin: r.k_min,
    legalBasis: r.legal_basis,
    // The issuer as the pinned key names it, not as the request claims
    issuer: government?.organisation ?? r.issuer.organisation,
    issuedAt: r.issued_at,
    deadline: r.deadline,
    open: now.getTime() < Date.parse(r.deadline),
    refused: result.ok ? null : REASONS[result.code],
  };
  return { item, request: result.ok ? r : null };
}

function refusedItem(requestId: string, code: 'malformed'): InboxItem {
  return {
    requestId,
    question: '',
    unit: '',
    maxValue: '0',
    decimals: 0,
    kMin: '0',
    legalBasis: '',
    issuer: '',
    issuedAt: '',
    deadline: '',
    open: false,
    refused: REASONS[code],
  };
}
