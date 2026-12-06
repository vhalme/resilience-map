import {
  fromB64url,
  signingKeyFromSeed,
  type AggregatorList,
  type Party,
  type SigningKey,
} from '@resmap/crypto';
import { z } from 'zod';

/**
 * Keys for issuing requests and checking results (ADR 0005 decision 5, ADR 0020):
 * - one Ed25519 key per tenant, so a request proves which body asked;
 * - the aggregator list: whom requests name as A and B, and whose signatures a result must
 *   carry. The API only reads the list; owners and aggregators pin their own copy, so the
 *   API naming anyone else gets every request refused (PROTOCOL.md 5.1, 5.2).
 *
 * The secrets come from the environment (a generated .env block locally, a Kubernetes
 * secret later; a KMS or HSM in production), never from the database.
 */
export interface RequestKeys {
  tenants: Map<string, { organisation: string; key: SigningKey }>;
  aggregators: Record<Party, { hpke_pub: string; hpke_kid: string }>;
  /** The parties' result-signing public keys */
  resultPubs: Record<Party, Uint8Array>;
}

const TenantKeys = z.record(
  z.string().min(1),
  z.object({ organisation: z.string().min(1), seed: z.string().min(43) }),
);

const Entry = z.object({
  operator: z.string().min(1),
  hpke_pub: z.string().min(43),
  hpke_kid: z.string().min(1),
  sign_pub: z.string().min(43),
  sign_kid: z.string().min(1),
  peer_pub: z.string().min(43),
});

export const AggregatorListSchema = z.object({
  type: z.literal('aggregator_list'),
  v: z.literal('1'),
  issued_at: z.string(),
  aggregators: z.object({ A: Entry, B: Entry }),
  certification: z.object({ pub: z.string().min(43), kid: z.string().min(1) }),
}) satisfies z.ZodType<AggregatorList>;

/** null when keys are not configured: request and aggregation routes then answer 503. */
export function requestKeysFromEnv(env: NodeJS.ProcessEnv): RequestKeys | null {
  const { TENANT_SIGNING_KEYS, AGGREGATOR_LIST } = env;
  if (!TENANT_SIGNING_KEYS || !AGGREGATOR_LIST) return null;
  const parsed = TenantKeys.parse(JSON.parse(TENANT_SIGNING_KEYS));
  const list = AggregatorListSchema.parse(JSON.parse(AGGREGATOR_LIST));
  const listed = (p: Party) => ({
    hpke_pub: list.aggregators[p].hpke_pub,
    hpke_kid: list.aggregators[p].hpke_kid,
  });
  return {
    tenants: new Map(
      Object.entries(parsed).map(([tenant, t]) => [
        tenant,
        { organisation: t.organisation, key: signingKeyFromSeed(fromB64url(t.seed)) },
      ]),
    ),
    aggregators: { A: listed('A'), B: listed('B') },
    resultPubs: {
      A: fromB64url(list.aggregators.A.sign_pub),
      B: fromB64url(list.aggregators.B.sign_pub),
    },
  };
}
