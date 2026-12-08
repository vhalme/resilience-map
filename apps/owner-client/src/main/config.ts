import { fromB64url, kidOf, type AggregatorList } from '@resmap/crypto';
import { z } from 'zod';

/**
 * What the owner client trusts and where it connects (SPEC C8, ADR 0022, PROTOCOL.md 3):
 * - the aggregator list and the government keys of the tenants it answers, pinned here and
 *   never taken from the API (which could otherwise name aggregators or sign for itself);
 * - the addresses of the API, the identity provider and both aggregators.
 *
 * Read from the environment in development (`pnpm keys:dev` writes the keys into .env) and
 * from a JSON file next to the app in a packaged build.
 */
export interface OwnerConfig {
  apiUrl: string;
  issuer: string;
  clientId: string;
  aggregatorUrls: { A: string; B: string };
  list: AggregatorList;
  /** Government keys this organisation answers, by kid */
  governmentPubs: Map<string, { organisation: string; pub: Uint8Array }>;
}

const b64 = z.string().regex(/^[A-Za-z0-9_-]+$/);
const Entry = z.object({
  operator: z.string(),
  hpke_pub: b64,
  hpke_kid: b64,
  sign_pub: b64,
  sign_kid: b64,
  peer_pub: b64,
});
const ListSchema = z.object({
  type: z.literal('aggregator_list'),
  v: z.literal('1'),
  issued_at: z.string(),
  aggregators: z.object({ A: Entry, B: Entry }),
  certification: z.object({ pub: b64, kid: b64 }),
}) satisfies z.ZodType<AggregatorList>;
const GovernmentKeys = z.record(z.string(), z.object({ organisation: z.string(), pub: b64 }));

export const ConfigFile = z.object({
  apiUrl: z.url(),
  issuer: z.url(),
  clientId: z.string().default('resmap-owner'),
  aggregatorUrls: z.object({ A: z.url(), B: z.url() }),
  aggregatorList: ListSchema,
  governmentKeys: GovernmentKeys,
});

export function configFrom(file: z.input<typeof ConfigFile>): OwnerConfig {
  const c = ConfigFile.parse(file);
  const governmentPubs = new Map(
    Object.values(c.governmentKeys).map((g) => {
      const pub = fromB64url(g.pub);
      return [kidOf(pub), { organisation: g.organisation, pub }] as const;
    }),
  );
  if (governmentPubs.size === 0) throw new Error('no government keys: nobody to answer');
  return {
    apiUrl: c.apiUrl,
    issuer: c.issuer,
    clientId: c.clientId,
    aggregatorUrls: c.aggregatorUrls,
    list: c.aggregatorList,
    governmentPubs,
  };
}

/** Development: the same variables the other services read from .env. */
export function configFromEnv(env: NodeJS.ProcessEnv): OwnerConfig {
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is not set (pnpm keys:dev, then load .env)`);
    return v;
  };
  return configFrom({
    apiUrl: env.API_URL ?? 'http://localhost:3000',
    issuer: env.OIDC_ISSUER ?? 'http://localhost:8180/realms/resmap',
    aggregatorUrls: {
      A: env.AGGREGATOR_A_URL ?? 'http://localhost:3201',
      B: env.AGGREGATOR_B_URL ?? 'http://localhost:3202',
    },
    aggregatorList: JSON.parse(need('AGGREGATOR_LIST')) as AggregatorList,
    governmentKeys: JSON.parse(need('GOVERNMENT_PUBLIC_KEYS')) as Record<
      string,
      { organisation: string; pub: string }
    >,
  });
}
