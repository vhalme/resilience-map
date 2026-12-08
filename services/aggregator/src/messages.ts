import type {
  AggregatorList,
  Certificate,
  Enrolment,
  Invitation,
  Request,
  Result,
  Submission,
} from '@resmap/crypto';
import { z } from 'zod';

/**
 * Shapes of the messages an aggregator reads (PROTOCOL.md 3-4). Shape only: whether a
 * message is genuine is decided by its signature, in @resmap/crypto. Objects are strict,
 * because a field the signer added but we dropped would make a genuine signature fail
 * for a reason nobody could see.
 */

const str = (max = 512) => z.string().min(1).max(max);
const b64 = (max = 256) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(max);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const party = z.enum(['A', 'B']);
const listedKey = z.strictObject({ hpke_pub: b64(), hpke_kid: b64() });

export const RequestSchema = z.strictObject({
  type: z.literal('request'),
  v: z.literal('1'),
  request_id: uuid,
  question: str(2000),
  field: str(),
  unit: str(),
  scale: str(32),
  max_value: str(32),
  k_min: str(32),
  legal_basis: str(2000),
  target_group: str(),
  issued_at: str(64),
  deadline: str(64),
  issuer: z.strictObject({ organisation: str(), kid: b64() }),
  aggregators: z.strictObject({ A: listedKey, B: listedKey }),
  signature: b64(),
}) satisfies z.ZodType<Request>;

export const InvitationSchema = z.strictObject({
  type: z.literal('invitation'),
  v: z.literal('1'),
  request_id: uuid,
  owner_ids: z.array(str(128)).max(10_000),
  kid: b64(),
  signature: b64(),
}) satisfies z.ZodType<Invitation>;

const CertificateSchema = z.strictObject({
  type: z.literal('certificate'),
  v: z.literal('1'),
  owner_id: str(128),
  owner_pub: b64(),
  owner_kid: b64(),
  valid_from: str(64),
  valid_until: str(64),
  kid: b64(),
  signature: b64(),
}) satisfies z.ZodType<Certificate>;

export const SubmissionSchema = z.strictObject({
  type: z.literal('submission'),
  v: z.literal('1'),
  submission_id: uuid,
  request_id: uuid,
  owner_id: str(128),
  party,
  enc: b64(),
  ct: b64(),
  submitted_at: str(64),
  certificate: CertificateSchema,
  signature: b64(),
}) satisfies z.ZodType<Submission>;

export const EnrolmentSchema = z.strictObject({
  type: z.literal('enrolment'),
  v: z.literal('1'),
  owner_id: str(128),
  owner_pub: b64(),
  owner_kid: b64(),
  code: str(64),
  requested_at: str(64),
  signature: b64(),
}) satisfies z.ZodType<Enrolment>;

/** What `GET /api/aggregation/requests` returns (PROTOCOL.md 7); items are checked one by one. */
export const OpenRequestsSchema = z.object({
  items: z.array(
    z.object({ request: z.unknown(), invitation: z.unknown(), received: z.array(party) }),
  ),
});

export const ResultSchema = z.strictObject({
  type: z.literal('result'),
  v: z.literal('1'),
  request_id: uuid,
  party,
  sum: str(32),
  count: str(32),
  owners_mac: b64(),
  computed_at: str(64),
  kid: b64(),
  signature: b64(),
}) satisfies z.ZodType<Result>;

const Entry = z.strictObject({
  operator: str(),
  hpke_pub: b64(),
  hpke_kid: b64(),
  sign_pub: b64(),
  sign_kid: b64(),
  peer_pub: b64(),
});

export const AggregatorListSchema = z.strictObject({
  type: z.literal('aggregator_list'),
  v: z.literal('1'),
  issued_at: str(64),
  aggregators: z.strictObject({ A: Entry, B: Entry }),
  certification: z.strictObject({ pub: b64(), kid: b64() }),
}) satisfies z.ZodType<AggregatorList>;
