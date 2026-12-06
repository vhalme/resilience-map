import { generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { buildApp, type ObservationReader } from '../src/app.ts';
import { CSRF_HEADER, LOGIN_COOKIE, safeReturnTo, SESSION_COOKIE } from '../src/auth/plugin.ts';
import { routes } from '../src/contracts.ts';
import { ANALYST_A, OWNER, testAuth, tokenFor } from './support/auth.ts';

process.env.NODE_ENV = 'test';

// SPEC C5 acceptance: unauthenticated requests are rejected; ADR 0016: the web login.

const reader = new Proxy({} as ObservationReader, {
  get: (_, name) => (name === 'parseTradeEdge' ? () => ({}) : () => Promise.resolve(undefined)),
});

/** A concrete URL for a route pattern */
const example = (url: string) =>
  url
    .replace(':market', 'DE')
    .replace(':material', 'gallium')
    .replace(':id', '00000000-0000-4000-8000-000000000000');

const cookieFrom = (setCookie: string | string[] | undefined, name: string) => {
  const all = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return all.find((c) => c.startsWith(`${name}=`));
};
const valueOf = (cookie: string | undefined) => cookie?.split(';')[0]!.split('=')[1] ?? '';

describe('access declarations', () => {
  it('only health, the login routes and the public key directory are public', () => {
    const open = routes.filter((r) => r.access === 'public').map((r) => `${r.method} ${r.url}`);
    expect(open.sort()).toEqual([
      'GET /api/auth/callback',
      'GET /api/auth/login',
      'GET /api/health',
      'GET /api/keys', // owners and aggregators pin these public keys (PROTOCOL.md 3)
      'POST /api/auth/logout',
    ]);
  });

  const closed = routes.filter((r) => r.access !== 'public');
  it.each(closed)('$method $url answers 401 without a login', async (r) => {
    const app = buildApp(reader, testAuth().deps);
    const res = await app.inject({ method: r.method, url: example(r.url), payload: {} });
    expect(res.statusCode).toBe(401);
  });
});

describe('bearer tokens', () => {
  const get = async (authorization: string) =>
    buildApp(reader, testAuth().deps).inject({
      url: '/api/auth/me',
      headers: { authorization },
    });

  it('a valid token gives the principal', async () => {
    const res = await get(`Bearer ${await tokenFor(ANALYST_A)}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(ANALYST_A); // Keycloak's own roles are dropped
  });

  it.each([
    ['expired', { expiresIn: Math.floor(Date.now() / 1000) - 60 }],
    ['from another issuer', { issuer: 'https://evil.example/realms/resmap' }],
    ['for another audience', { audience: 'other-api' }],
  ])('rejects a token %s', async (_, opts) => {
    expect((await get(`Bearer ${await tokenFor(ANALYST_A, opts)}`)).statusCode).toBe(401);
  });

  it('rejects a token signed with another key', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    expect((await get(`Bearer ${await tokenFor(ANALYST_A, { key: privateKey })}`)).statusCode).toBe(
      401,
    );
  });

  it('an owner may not read analyst routes', async () => {
    const res = await buildApp(reader, testAuth().deps).inject({
      url: '/api/network/start-nodes?country=DE',
      headers: { authorization: `Bearer ${await tokenFor(OWNER)}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('bearer requests need no CSRF header (no ambient credentials)', async () => {
    const res = await buildApp(reader, testAuth().deps).inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${await tokenFor(ANALYST_A)}` },
      payload: { nonsense: true },
    });
    expect(res.statusCode).toBe(400); // past auth, stopped by validation
  });
});

describe('web login (backend for frontend)', () => {
  async function login(t = testAuth(), returnTo = '/#/scenario') {
    const app = buildApp(reader, t.deps);
    const start = await app.inject(`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
    const loginCookie = cookieFrom(start.headers['set-cookie'], LOGIN_COOKIE);
    const to = new URL(start.headers.location!);
    const callback = await app.inject({
      url: `/api/auth/callback?code=abc&state=${to.searchParams.get('state')}`,
      cookies: { [LOGIN_COOKIE]: valueOf(loginCookie) },
    });
    const session = valueOf(cookieFrom(callback.headers['set-cookie'], SESSION_COOKIE));
    return { app, t, start, to, loginCookie, callback, session };
  }

  it('sends the browser to Keycloak with PKCE (S256)', async () => {
    const { start, to, loginCookie } = await login();
    expect(start.statusCode).toBe(302);
    expect(to.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(to.searchParams.get('redirect_uri')).toBe('http://localhost:5180/api/auth/callback');
    expect(loginCookie).toMatch(/HttpOnly/);
    expect(loginCookie).toMatch(/SameSite=Lax/);
  });

  it('the callback sets a Strict, httpOnly, Secure session cookie and keeps tokens server-side', async () => {
    const { callback, t, session } = await login();
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe('/#/scenario');
    const cookie = cookieFrom(callback.headers['set-cookie'], SESSION_COOKIE)!;
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/'])
      expect(cookie).toContain(flag);
    // The cookie is an opaque id; the store holds only its hash, never the id itself.
    expect(t.store.sessions.size).toBe(1);
    expect(t.store.sessions.has(session)).toBe(false);
    expect(JSON.stringify(callback.headers)).not.toContain('eyJ'); // no JWT reaches the browser
  });

  it('the session cookie logs the user in', async () => {
    const { app, session } = await login();
    const me = await app.inject({ url: '/api/auth/me', cookies: { [SESSION_COOKIE]: session } });
    expect(me.json()).toEqual(ANALYST_A);
  });

  it('a pending login can be completed once', async () => {
    const { app, to, loginCookie } = await login();
    const again = await app.inject({
      url: `/api/auth/callback?code=abc&state=${to.searchParams.get('state')}`,
      cookies: { [LOGIN_COOKIE]: valueOf(loginCookie) },
    });
    expect(again.statusCode).toBe(400);
  });

  it('a callback without its login cookie is refused', async () => {
    const t = testAuth();
    const app = buildApp(reader, t.deps);
    const start = await app.inject('/api/auth/login');
    const state = new URL(start.headers.location!).searchParams.get('state');
    const res = await app.inject(`/api/auth/callback?code=abc&state=${state}`);
    expect(res.statusCode).toBe(400);
    expect(t.store.sessions.size).toBe(0);
  });

  it.each(['//evil.example/', 'https://evil.example/', '/\\evil.example', 'evil'])(
    'never returns to %s after login (open redirect)',
    (to) => expect(safeReturnTo(to)).toBe('/'),
  );

  it('a session request that changes state needs the CSRF header', async () => {
    const { app, session } = await login();
    const post = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: '/api/scenarios',
        cookies: { [SESSION_COOKIE]: session },
        headers,
        payload: { nonsense: true },
      });
    expect((await post({})).statusCode).toBe(403);
    expect((await post({ [CSRF_HEADER]: '1' })).statusCode).toBe(400); // past auth
  });

  it('refreshes the access token on the server when it runs out', async () => {
    let clock = new Date();
    const t = testAuth({ now: () => clock });
    const { app, session } = await login(t);
    clock = new Date(clock.getTime() + 6 * 60_000);
    const me = await app.inject({ url: '/api/auth/me', cookies: { [SESSION_COOKIE]: session } });
    expect(me.statusCode).toBe(200);
    expect(t.oidc.refreshes).toBe(1);
  });

  it('ends the session when Keycloak refuses the refresh (logged out or disabled there)', async () => {
    let clock = new Date();
    const t = testAuth({ now: () => clock });
    const { app, session } = await login(t);
    t.oidc.refreshFails = true;
    clock = new Date(clock.getTime() + 6 * 60_000);
    const me = await app.inject({ url: '/api/auth/me', cookies: { [SESSION_COOKIE]: session } });
    expect(me.statusCode).toBe(401);
    expect(t.store.sessions.size).toBe(0);
  });

  it('logout deletes the session and returns Keycloak’s logout address', async () => {
    const { app, t, session } = await login();
    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { [SESSION_COOKIE]: session },
      headers: { [CSRF_HEADER]: '1' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json<{ logoutUrl: string }>().logoutUrl).toContain('/logout');
    expect(t.store.sessions.size).toBe(0);
    const me = await app.inject({ url: '/api/auth/me', cookies: { [SESSION_COOKIE]: session } });
    expect(me.statusCode).toBe(401);
  });
});
