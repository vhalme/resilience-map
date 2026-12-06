import { createHash, randomBytes } from 'node:crypto';
import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { CSRF_HEADER } from '@resmap/shared';
import type { z } from 'zod';
import { CallbackQuery, LoginQuery, LogoutResponse, MeResponse, routes } from '../contracts.ts';
import { challengeFor, randomVerifier, type OidcClient, type Tokens } from './oidc.ts';
import { allows, Principal, type Access } from './principal.ts';
import type { SessionStore } from './store.ts';
import { logins } from '../telemetry/metrics.ts';
import type { TokenVerifier } from './tokens.ts';

/**
 * Login and access control (SPEC C5, ADR 0016).
 *
 * Two ways in, one principal:
 * - `Authorization: Bearer <access token>` (owner client, MCP agent): the token is checked
 *   against the issuer's keys on every request.
 * - the session cookie (web app): an opaque id; the tokens stay in `auth_session`. When the
 *   access token is near expiry the API refreshes it, so a user disabled or logged out in
 *   Keycloak loses access within one token lifetime (5 minutes).
 *
 * Every route declares its access in contracts.ts; this hook enforces it before the
 * handler runs.
 */

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}

export interface AuthDeps {
  verifier: TokenVerifier;
  oidc: OidcClient;
  store: SessionStore;
  /** The address browsers use, e.g. http://localhost:5180; callbacks and logout return here */
  webOrigin: string;
  now?: () => Date;
}

/**
 * `__Host-` makes the browser insist on Secure, Path=/ and no Domain, so no other host or
 * path can set or overwrite the cookie. Browsers treat http://localhost as secure, so this
 * works in local development too.
 */
export const SESSION_COOKIE = '__Host-resmap_session';
/**
 * The pending login. SameSite=Lax, not Strict: the callback is a top-level navigation coming
 * back from Keycloak, which in production is another site, and a Strict cookie would not be
 * sent with it.
 */
export const LOGIN_COOKIE = '__Host-resmap_login';
/**
 * Requests that change state through a session must carry this header. A page on another
 * site cannot add a custom header without a CORS preflight, which this API never grants;
 * with SameSite=Strict this is the CSRF defence (ADR 0016).
 */
export { CSRF_HEADER };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const LOGIN_TTL_MS = 10 * 60_000;
/** Refresh this long before the access token runs out */
const REFRESH_EARLY_MS = 30_000;

const hash = (id: string) => createHash('sha256').update(id).digest('base64url');
const randomId = () => randomBytes(32).toString('base64url');

/** Only a path on this site: never `//evil.example` or an absolute URL (open redirect). */
export function safeReturnTo(value: string | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
    return '/';
  return value;
}

function accessOf(method: string, url: string | undefined): Access | undefined {
  if (!url) return undefined;
  return routes.find((r) => r.method === method && r.url === url)?.access;
}

export function registerAuth(app: FastifyInstance, deps: AuthDeps): void {
  const now = deps.now ?? (() => new Date());
  const cookieOptions = { path: '/', httpOnly: true, secure: true } as const;
  void app.register(cookie);
  app.decorateRequest('principal', null);

  async function fromSession(req: FastifyRequest, reply: FastifyReply): Promise<Principal | null> {
    const id = req.cookies[SESSION_COOKIE];
    if (!id) return null;
    const key = hash(id);
    const s = await deps.store.getSession(key);
    if (!s) {
      reply.clearCookie(SESSION_COOKIE, cookieOptions);
      return null;
    }
    if (s.access_expires_at.getTime() - REFRESH_EARLY_MS > now().getTime())
      return Principal.parse(s.principal);
    try {
      if (!s.refresh_token) throw new Error('no refresh token');
      const t = await deps.oidc.refresh(s.refresh_token);
      const principal = await deps.verifier(t.accessToken);
      await deps.store.updateSessionTokens(key, {
        principal,
        access_token: t.accessToken,
        refresh_token: t.refreshToken ?? s.refresh_token,
        access_expires_at: expiry(t.expiresIn),
        expires_at: sessionExpiry(t),
      });
      return principal;
    } catch (e) {
      // Keycloak refused: the user logged out there, was disabled, or the session ran out.
      req.log.info({ err: e }, 'session refresh failed; session ended');
      await deps.store.deleteSession(key);
      reply.clearCookie(SESSION_COOKIE, cookieOptions);
      return null;
    }
  }

  const expiry = (seconds: number) => new Date(now().getTime() + seconds * 1000);
  /** The session lives as long as Keycloak lets the refresh token live (idle timeout). */
  const sessionExpiry = (t: Tokens) => expiry(t.refreshExpiresIn ?? t.expiresIn);

  app.addHook('onRequest', async (req, reply) => {
    const auth = req.headers.authorization;
    let viaSession = false;
    if (auth?.startsWith('Bearer ')) {
      try {
        req.principal = await deps.verifier(auth.slice('Bearer '.length));
      } catch {
        return reply.code(401).send({ error: 'invalid or expired token' });
      }
    } else {
      req.principal = await fromSession(req, reply);
      viaSession = req.principal !== null;
    }

    const access = accessOf(req.method === 'HEAD' ? 'GET' : req.method, req.routeOptions.url);
    if (access === undefined) return; // no such route: Fastify answers 404

    if (viaSession && !SAFE_METHODS.has(req.method) && req.headers[CSRF_HEADER] !== '1')
      return reply.code(403).send({ error: `missing ${CSRF_HEADER} header` });

    const verdict = allows(access, req.principal);
    if (verdict === 'unauthenticated') return reply.code(401).send({ error: 'login required' });
    if (verdict === 'forbidden') return reply.code(403).send({ error: 'not allowed' });
  });

  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get('/api/auth/login', { schema: { querystring: LoginQuery } }, async (req, reply) => {
    const id = randomId();
    const login = {
      id_hash: hash(id),
      state: randomId(),
      nonce: randomId(),
      code_verifier: randomVerifier(),
      return_to: safeReturnTo(req.query.returnTo),
      expires_at: new Date(now().getTime() + LOGIN_TTL_MS),
    };
    await deps.store.insertLogin(login);
    const url = await deps.oidc.authorizationUrl({
      redirectUri: `${deps.webOrigin}/api/auth/callback`,
      state: login.state,
      nonce: login.nonce,
      codeChallenge: await challengeFor(login.code_verifier),
    });
    reply.setCookie(LOGIN_COOKIE, id, {
      ...cookieOptions,
      sameSite: 'lax',
      maxAge: LOGIN_TTL_MS / 1000,
    });
    return reply.redirect(url.href);
  });

  typed.get(
    '/api/auth/callback',
    { schema: { querystring: CallbackQuery } },
    async (req, reply) => {
      const id = req.cookies[LOGIN_COOKIE];
      reply.clearCookie(LOGIN_COOKIE, cookieOptions);
      const login = id ? await deps.store.takeLogin(hash(id)) : undefined;
      if (!login || req.query.error)
        return reply.code(400).send({ error: req.query.error ?? 'login expired; try again' });
      let tokens: Tokens;
      let principal: Principal;
      try {
        tokens = await deps.oidc.exchange({
          callbackUrl: new URL(req.url, deps.webOrigin),
          state: login.state,
          nonce: login.nonce,
          codeVerifier: login.code_verifier,
        });
        principal = await deps.verifier(tokens.accessToken);
      } catch (e) {
        req.log.warn({ err: e }, 'login callback rejected');
        logins.add(1, { result: 'failed' });
        return reply.code(400).send({ error: 'login could not be completed' });
      }
      const sessionId = randomId();
      await deps.store.insertSession({
        id_hash: hash(sessionId),
        user_id: principal.userId,
        tenant: principal.tenant,
        principal,
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        id_token: tokens.idToken,
        access_expires_at: expiry(tokens.expiresIn),
        expires_at: sessionExpiry(tokens),
      });
      logins.add(1, { result: 'ok' });
      reply.setCookie(SESSION_COOKIE, sessionId, { ...cookieOptions, sameSite: 'strict' });
      return reply.redirect(login.return_to);
    },
  );

  typed.get('/api/auth/me', { schema: { response: { 200: MeResponse } } }, (req) => {
    return req.principal!; // access 'authenticated': the hook guarantees a principal
  });

  typed.post(
    '/api/auth/logout',
    { schema: { response: { 200: LogoutResponse } } },
    async (req, reply) => {
      const id = req.cookies[SESSION_COOKIE];
      let idToken: string | null = null;
      if (id) {
        const s = await deps.store.getSession(hash(id));
        idToken = s?.id_token ?? null;
        await deps.store.deleteSession(hash(id));
      }
      reply.clearCookie(SESSION_COOKIE, cookieOptions);
      // Ends the Keycloak session too; otherwise "log in" would silently log straight back in.
      const url = await deps.oidc.logoutUrl({
        idToken,
        postLogoutRedirectUri: `${deps.webOrigin}/`,
      });
      return { logoutUrl: url.href } satisfies z.infer<typeof LogoutResponse>;
    },
  );
}
