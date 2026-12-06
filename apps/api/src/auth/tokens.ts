import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { principalFromClaims, type Principal } from './principal.ts';

/**
 * Checks an access token: signature against the issuer's keys, issuer, audience, expiry.
 * Used for bearer tokens and for the tokens the web session holds, so both paths trust
 * exactly the same thing.
 */
export type TokenVerifier = (token: string) => Promise<Principal>;

export function createTokenVerifier(opts: {
  issuer: string;
  audience: string;
  /** The issuer's signing keys; `remoteKeys(jwksUri)` in production, local keys in tests */
  keys: JWTVerifyGetKey;
}): TokenVerifier {
  return async (token) => {
    const { payload } = await jwtVerify(token, opts.keys, {
      issuer: opts.issuer,
      audience: opts.audience,
      algorithms: ['RS256', 'ES256', 'EdDSA'],
      clockTolerance: 5,
    });
    return principalFromClaims(payload);
  };
}

/**
 * The issuer's published keys, looked up on first use (so the API starts even while
 * Keycloak is still starting). jose caches them and fetches again when a token names a key
 * it hasn't seen, which is how Keycloak key rotation reaches us.
 */
export function remoteKeys(jwksUri: () => Promise<string>): JWTVerifyGetKey {
  let keys: ReturnType<typeof createRemoteJWKSet> | undefined;
  return async (header, token) => {
    keys ??= createRemoteJWKSet(new URL(await jwksUri()));
    return keys(header, token);
  };
}
