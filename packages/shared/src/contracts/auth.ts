import { z } from 'zod';

/** Who is calling (SPEC C5). The API's /api/auth/me answers with this shape. */

/** `aggregator`: the service accounts of aggregators A and B (ADR 0020), never a person. */
export const ROLES = ['analyst', 'admin', 'owner', 'aggregator'] as const;
export type Role = (typeof ROLES)[number];

export const Principal = z.object({
  userId: z.string().min(1),
  name: z.string(),
  /** The government body the user works for (ADR 0017); owners have none. */
  tenant: z.string().min(1).nullable(),
  /** The company an owner answers for (C4); analysts have none. */
  organisation: z.string().min(1).nullable(),
  roles: z.array(z.enum(ROLES)),
});
export type Principal = z.infer<typeof Principal>;

export const LogoutResponse = z.object({
  /** Keycloak's logout page, which ends its session and returns to the app */
  logoutUrl: z.url(),
});

/** Header that state-changing requests made with the session cookie must carry (ADR 0016) */
export const CSRF_HEADER = 'x-resmap-csrf';
