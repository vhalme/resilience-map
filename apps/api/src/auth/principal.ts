import { z } from 'zod';

/**
 * Who is calling (SPEC C5). Both ways in (session cookie, bearer token) end here, so routes
 * and tests see one shape whatever the client.
 */

export const ROLES = ['analyst', 'admin', 'owner'] as const;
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

/** Who may call a route: anyone, any logged-in user, or users with one of the roles. */
export type Access = 'public' | 'authenticated' | readonly Role[];

/** Claims as Keycloak puts them in an access token (realm file in infra/keycloak). */
const KeycloakClaims = z.object({
  sub: z.string().min(1),
  preferred_username: z.string().optional(),
  name: z.string().optional(),
  tenant: z.string().min(1).optional(),
  organisation: z.string().min(1).optional(),
  realm_access: z.object({ roles: z.array(z.string()) }).optional(),
});

export function principalFromClaims(claims: unknown): Principal {
  const c = KeycloakClaims.parse(claims);
  const known = new Set<string>(ROLES);
  return {
    userId: c.sub,
    name: c.name ?? c.preferred_username ?? c.sub,
    tenant: c.tenant ?? null,
    organisation: c.organisation ?? null,
    // Keycloak adds its own roles (offline_access, default-roles-…); keep only ours.
    roles: (c.realm_access?.roles ?? []).filter((r): r is Role => known.has(r)),
  };
}

export function allows(
  access: Access,
  p: Principal | null,
): 'ok' | 'unauthenticated' | 'forbidden' {
  if (access === 'public') return 'ok';
  if (!p) return 'unauthenticated';
  if (access === 'authenticated') return 'ok';
  return access.some((r) => p.roles.includes(r)) ? 'ok' : 'forbidden';
}
