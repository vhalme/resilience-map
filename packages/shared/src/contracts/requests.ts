import { z } from 'zod';

/**
 * Data requests to owners (SPEC C4, PROTOCOL.md 4). The signed request travels exactly as
 * the protocol defines it: every number is a decimal string, so nothing here is a bare
 * number and nothing needs a Quantity.
 */

const Uint = z.string().regex(/^(0|[1-9][0-9]*)$/);
const HpkeKey = z.object({ hpke_pub: z.string(), hpke_kid: z.string() });

export const SignedRequest = z.object({
  type: z.literal('request'),
  v: z.literal('1'),
  request_id: z.uuid(),
  question: z.string(),
  field: z.string(),
  unit: z.string(),
  scale: Uint,
  max_value: Uint,
  k_min: Uint,
  legal_basis: z.string(),
  target_group: z.string(),
  issued_at: z.string(),
  deadline: z.string(),
  issuer: z.object({ organisation: z.string(), kid: z.string() }),
  aggregators: z.object({ A: HpkeKey, B: HpkeKey }),
  signature: z.string(),
});
export type SignedRequest = z.infer<typeof SignedRequest>;

/**
 * The lowest k an analyst may choose. With k = 1 a "total" would be one company's figure;
 * 3 is the usual threshold rule in statistical disclosure control. The default is 5.
 */
export const MIN_K = 3;

/** Bases on which a request may ask. The owner client shows it before anything else. */
export const LEGAL_BASES = ['voluntary', 'IMERA emergency information request'] as const;

/** What an analyst asks (SPEC C4). The API adds ids, keys, the issuer and the signature. */
export const CreateDataRequest = z.object({
  question: z.string().min(10).max(300),
  field: z.enum(['stock', 'spare_capacity']),
  unit: z.enum(['kg', 'kg/month']),
  scale: z.enum(['1', '10', '100', '1000']).default('1000'),
  max_value: Uint,
  k_min: Uint.default('5').refine((k) => Number(k) >= MIN_K, {
    message: `k must be at least ${MIN_K}`,
  }),
  legal_basis: z.enum(LEGAL_BASES),
  target_group: z.string().regex(/^group:[A-Z]{2}:[a-z0-9_]+(:[a-z0-9_]+)?$/),
  deadline: z.iso.datetime({ offset: true }),
});
export type CreateDataRequest = z.infer<typeof CreateDataRequest>;

export const DataRequestResponse = z.object({
  request: SignedRequest,
  /** How many organisations were invited, as a decimal string (who they are is not shown) */
  invited: Uint,
  created_by: z.string(),
  created_at: z.string(),
});

export const DataRequestList = z.object({ requests: z.array(DataRequestResponse) });

export const DataRequestParams = z.object({ id: z.uuid() });

/** Public keys owners and aggregators pin (PROTOCOL.md 3). */
export const KeyDirectory = z.object({
  tenants: z.array(
    z.object({ tenant: z.string(), organisation: z.string(), kid: z.string(), public: z.string() }),
  ),
  aggregators: z.object({ A: HpkeKey, B: HpkeKey }),
});
