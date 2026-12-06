import * as client from 'openid-client';

/**
 * The few things the backend for frontend asks of the identity provider (ADR 0016). An
 * interface so route tests run without Keycloak; `keycloakOidc` is the real one.
 */
export interface OidcClient {
  /** Where to send the browser, with PKCE (S256), state and nonce */
  authorizationUrl(p: {
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
  }): Promise<URL>;
  /** Exchanges the code; checks state, PKCE and the ID token's nonce */
  exchange(p: {
    callbackUrl: URL;
    state: string;
    nonce: string;
    codeVerifier: string;
  }): Promise<Tokens>;
  refresh(refreshToken: string): Promise<Tokens>;
  logoutUrl(p: { idToken: string | null; postLogoutRedirectUri: string }): Promise<URL>;
  /** Where the issuer publishes its signing keys */
  jwksUri(): Promise<string>;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  idToken: string | null;
  /** seconds */
  expiresIn: number;
  /** seconds, Keycloak's `refresh_expires_in`; the session ends with it */
  refreshExpiresIn: number | null;
}

export const randomVerifier = () => client.randomPKCECodeVerifier();
export const challengeFor = (verifier: string) => client.calculatePKCECodeChallenge(verifier);

/**
 * Keycloak through openid-client. `discoveryUrl` may differ from the issuer: in Compose the
 * API reaches Keycloak as http://keycloak:8080 while browsers and tokens use the public
 * address. Keycloak then serves back-channel endpoints at the internal address and keeps
 * the public issuer, so we read the metadata ourselves rather than let `discovery()` insist
 * that the two addresses match.
 */
export function keycloakOidc(opts: {
  issuer: string;
  discoveryUrl?: string;
  clientId: string;
  clientSecret: string;
}): OidcClient {
  let config: Promise<client.Configuration> | undefined;
  const http = new URL(opts.issuer).protocol === 'http:';
  const get = () =>
    (config ??= (async () => {
      const base = (opts.discoveryUrl ?? opts.issuer).replace(/\/$/, '');
      const res = await fetch(`${base}/.well-known/openid-configuration`);
      if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`);
      const metadata = (await res.json()) as client.ServerMetadata;
      if (metadata.issuer !== opts.issuer)
        throw new Error(`OIDC issuer is ${metadata.issuer}, expected ${opts.issuer}`);
      const c = new client.Configuration(
        metadata,
        opts.clientId,
        undefined,
        client.ClientSecretPost(opts.clientSecret),
      );
      // Local development only: Keycloak on plain http://localhost
      if (http) client.allowInsecureRequests(c);
      return c;
    })().catch((e: unknown) => {
      config = undefined; // try again on the next request
      throw e;
    }));

  const tokens = (t: client.TokenEndpointResponse): Tokens => ({
    accessToken: t.access_token,
    refreshToken: t.refresh_token ?? null,
    idToken: t.id_token ?? null,
    expiresIn: t.expires_in ?? 60,
    refreshExpiresIn: typeof t.refresh_expires_in === 'number' ? t.refresh_expires_in : null,
  });

  return {
    async authorizationUrl(p) {
      return client.buildAuthorizationUrl(await get(), {
        redirect_uri: p.redirectUri,
        scope: 'openid profile email',
        code_challenge: p.codeChallenge,
        code_challenge_method: 'S256',
        state: p.state,
        nonce: p.nonce,
      });
    },
    async exchange(p) {
      const t = await client.authorizationCodeGrant(await get(), p.callbackUrl, {
        pkceCodeVerifier: p.codeVerifier,
        expectedState: p.state,
        expectedNonce: p.nonce,
        idTokenExpected: true,
      });
      return tokens(t);
    },
    async refresh(refreshToken) {
      return tokens(await client.refreshTokenGrant(await get(), refreshToken));
    },
    async logoutUrl(p) {
      const params: Record<string, string> = {
        post_logout_redirect_uri: p.postLogoutRedirectUri,
        client_id: opts.clientId,
      };
      if (p.idToken) params.id_token_hint = p.idToken;
      return client.buildEndSessionUrl(await get(), params);
    },
    async jwksUri() {
      const uri = (await get()).serverMetadata().jwks_uri;
      if (!uri) throw new Error('issuer publishes no jwks_uri');
      return uri;
    },
  };
}
