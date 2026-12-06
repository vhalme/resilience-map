import { fromB64url, kidOf, signingKeyFromSeed, type SigningKey } from '@resmap/crypto';
import { z } from 'zod';

/**
 * Keys for issuing requests (ADR 0005, decision 5): one Ed25519 key per tenant, so a
 * request proves which body asked, and the aggregators' HPKE public keys. The secrets come
 * from the environment (a generated .env block locally, a Kubernetes secret later; a KMS or
 * HSM in production), never from the database.
 */
export interface RequestKeys {
  tenants: Map<string, { organisation: string; key: SigningKey }>;
  aggregators: Record<'A' | 'B', { hpke_pub: string; hpke_kid: string }>;
}

const TenantKeys = z.record(
  z.string().min(1),
  z.object({ organisation: z.string().min(1), seed: z.string().min(43) }),
);

/** null when keys are not configured: request routes then answer 503. */
export function requestKeysFromEnv(env: NodeJS.ProcessEnv): RequestKeys | null {
  const { TENANT_SIGNING_KEYS, AGGREGATOR_A_HPKE_PUB, AGGREGATOR_B_HPKE_PUB } = env;
  if (!TENANT_SIGNING_KEYS || !AGGREGATOR_A_HPKE_PUB || !AGGREGATOR_B_HPKE_PUB) return null;
  const parsed = TenantKeys.parse(JSON.parse(TENANT_SIGNING_KEYS));
  const hpke = (pub: string) => ({ hpke_pub: pub, hpke_kid: kidOf(fromB64url(pub)) });
  return {
    tenants: new Map(
      Object.entries(parsed).map(([tenant, t]) => [
        tenant,
        { organisation: t.organisation, key: signingKeyFromSeed(fromB64url(t.seed)) },
      ]),
    ),
    aggregators: { A: hpke(AGGREGATOR_A_HPKE_PUB), B: hpke(AGGREGATOR_B_HPKE_PUB) },
  };
}
