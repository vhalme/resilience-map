import type { AuthLogin, AuthSession } from '@resmap/db';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildApp, type ObservationReader } from '../../src/app.ts';
import type { AuthDeps } from '../../src/auth/plugin.ts';
import { challengeFor, type OidcClient, type Tokens } from '../../src/auth/oidc.ts';
import type { Principal } from '../../src/auth/principal.ts';
import type { SessionStore } from '../../src/auth/store.ts';
import { createTokenVerifier } from '../../src/auth/tokens.ts';

/**
 * Test identity provider: a real key pair and real signed JWTs, so the verifier the API
 * uses in production is the one under test. Only Keycloak itself is replaced.
 */

export const ISSUER = 'https://idp.test/realms/resmap';
export const AUDIENCE = 'resmap-api';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' };
const keys = createLocalJWKSet({ keys: [jwk] });

export const ANALYST_A: Principal = {
  userId: 'user-ana',
  name: 'Ana Analyst',
  tenant: 'tenant-a',
  organisation: null,
  roles: ['analyst'],
};
export const ANALYST_B: Principal = { ...ANALYST_A, userId: 'user-sam', tenant: 'tenant-b' };
export const OWNER: Principal = {
  userId: 'user-olga',
  name: 'Olga Owner',
  tenant: null,
  organisation: 'company:demo',
  roles: ['owner'],
};

/** Aggregator A's service account (client credentials, ADR 0020 decision 1) */
export const AGGREGATOR_A: Principal = {
  userId: 'service-account-aggregator-a',
  name: 'service-account-aggregator-a',
  tenant: null,
  organisation: null,
  roles: ['aggregator'],
};

/** A signed access token for a principal, shaped like Keycloak's. */
export async function tokenFor(
  p: Principal,
  opts: { expiresIn?: string | number; issuer?: string; audience?: string; key?: CryptoKey } = {},
): Promise<string> {
  return new SignJWT({
    name: p.name,
    ...(p.tenant ? { tenant: p.tenant } : {}),
    ...(p.organisation ? { organisation: p.organisation } : {}),
    realm_access: { roles: [...p.roles, 'offline_access', 'default-roles-resmap'] },
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setSubject(p.userId)
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(opts.key ?? privateKey);
}

export function memoryStore(): SessionStore & {
  logins: Map<string, AuthLogin>;
  sessions: Map<string, AuthSession>;
} {
  const logins = new Map<string, AuthLogin>();
  const sessions = new Map<string, AuthSession>();
  return {
    logins,
    sessions,
    insertLogin: (l) => Promise.resolve(void logins.set(l.id_hash, l)),
    takeLogin: (h) => {
      const l = logins.get(h);
      logins.delete(h);
      return Promise.resolve(l && l.expires_at > new Date() ? l : undefined);
    },
    insertSession: (s) =>
      Promise.resolve(void sessions.set(s.id_hash, { ...s, created_at: new Date() })),
    getSession: (h) => {
      const s = sessions.get(h);
      return Promise.resolve(s && s.expires_at > new Date() ? s : undefined);
    },
    updateSessionTokens: (h, t) => {
      const s = sessions.get(h);
      if (s) sessions.set(h, { ...s, ...t });
      return Promise.resolve();
    },
    deleteSession: (h) => Promise.resolve(void sessions.delete(h)),
  };
}

/**
 * Stands in for Keycloak's endpoints. It remembers the PKCE challenge it was given and
 * refuses an exchange whose verifier doesn't match, like a real server.
 */
export function fakeOidc(user: () => Principal | null) {
  const challenges = new Map<string, string>();
  const issued = new Set<string>();
  const oidc: OidcClient & { refreshFails: boolean; refreshes: number } = {
    refreshFails: false,
    refreshes: 0,
    authorizationUrl(p) {
      challenges.set(p.state, p.codeChallenge);
      const u = new URL(`${ISSUER}/protocol/openid-connect/auth`);
      u.searchParams.set('state', p.state);
      u.searchParams.set('redirect_uri', p.redirectUri);
      u.searchParams.set('code_challenge', p.codeChallenge);
      return Promise.resolve(u);
    },
    async exchange(p) {
      const code = p.callbackUrl.searchParams.get('code');
      if (p.callbackUrl.searchParams.get('state') !== p.state) throw new Error('state mismatch');
      if (challenges.get(p.state) !== (await challengeFor(p.codeVerifier)))
        throw new Error('PKCE mismatch');
      if (!code || issued.has(code)) throw new Error('code reused');
      issued.add(code);
      return tokensFor(user());
    },
    async refresh() {
      oidc.refreshes++;
      if (oidc.refreshFails) throw new Error('invalid_grant');
      return tokensFor(user());
    },
    logoutUrl: (p) =>
      Promise.resolve(
        new URL(
          `${ISSUER}/protocol/openid-connect/logout?post_logout_redirect_uri=${encodeURIComponent(p.postLogoutRedirectUri)}`,
        ),
      ),
    jwksUri: () => Promise.resolve(`${ISSUER}/protocol/openid-connect/certs`),
  };
  async function tokensFor(p: Principal | null): Promise<Tokens> {
    if (!p) throw new Error('no user');
    return {
      accessToken: await tokenFor(p),
      refreshToken: 'refresh-' + p.userId,
      idToken: 'id-token-' + p.userId,
      expiresIn: 300,
      refreshExpiresIn: 1800,
    };
  }
  return oidc;
}

export function testAuth(opts: { user?: () => Principal | null; now?: () => Date } = {}) {
  const store = memoryStore();
  const oidc = fakeOidc(opts.user ?? (() => ANALYST_A));
  const deps: AuthDeps = {
    verifier: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys }),
    oidc,
    store,
    webOrigin: 'http://localhost:5180',
    ...(opts.now ? { now: opts.now } : {}),
  };
  return { deps, store, oidc };
}

/**
 * The app as seen by one caller with a bearer token (default: an analyst of tenant A), or
 * anonymously with `null`.
 */
export function testApp(reader: ObservationReader, who: Principal | null = ANALYST_A) {
  const app: FastifyInstance = buildApp(reader, testAuth().deps);
  return {
    app,
    async inject(opts: string | InjectOptions) {
      const o: InjectOptions = typeof opts === 'string' ? { url: opts } : opts;
      if (!who) return app.inject(o);
      const authorization = `Bearer ${await tokenFor(who)}`;
      return app.inject({ ...o, headers: { ...o.headers, authorization } });
    },
  };
}
