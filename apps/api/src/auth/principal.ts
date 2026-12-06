import { Principal, ROLES, type Role } from '@resmap/shared';
import { z } from 'zod';

export { Principal, ROLES, type Role };

/**
 * Who is calling (SPEC C5). Both ways in (session cookie, bearer token) end here, so routes
 * and tests see one shape whatever the client.
 */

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
