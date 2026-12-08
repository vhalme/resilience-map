import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { claimsOf, login } from '../src/index.ts';

// ADR 0022 decision 2: login as the organisation through the system browser, a loopback
// listener and PKCE (RFC 8252, RFC 7636). The "browser" here follows the redirect itself.

const ISSUER = 'https://idp.test/realms/resmap';
const jwt = (claims: Record<string, unknown>) =>
  `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

function fakeIdp(opts: { expiresIn?: number; organisation?: string | null } = {}) {
  const seen: { authorize?: URL; token: URLSearchParams[] } = { token: [] };
  const claims = {
    sub: 'u1',
    name: 'Demo Radar Systems Owner',
    ...(opts.organisation === null
      ? {}
      : { organisation: opts.organisation ?? 'company:demo-radar-systems' }),
  };
  const fetch = async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/.well-known/openid-configuration'))
      return Response.json({
        authorization_endpoint: `${ISSUER}/auth`,
        token_endpoint: `${ISSUER}/token`,
      });
    if (u === `${ISSUER}/token`) {
      const form = init?.body as URLSearchParams;
      seen.token.push(form);
      return Response.json({
        access_token: jwt({ ...claims, n: seen.token.length }),
        refresh_token: 'r1',
        expires_in: opts.expiresIn ?? 300,
      });
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  };
  return { fetch: fetch as typeof globalThis.fetch, seen };
}

/** A browser that signs in at once and follows the redirect to the app's listener */
const browser =
  (seen: { authorize?: URL }, tweak: (q: URLSearchParams) => void = () => {}) =>
  async (url: string) => {
    const u = new URL(url);
    seen.authorize = u;
    const back = new URL(u.searchParams.get('redirect_uri')!);
    back.searchParams.set('code', 'the-code');
    back.searchParams.set('state', u.searchParams.get('state')!);
    tweak(back.searchParams);
    await fetch(back);
  };

describe('login (RFC 8252 + PKCE)', () => {
  it('signs in through a loopback listener and proves the code with the verifier', async () => {
    const idp = fakeIdp();
    const s = await login({
      issuer: ISSUER,
      clientId: 'resmap-owner',
      openBrowser: browser(idp.seen),
      fetch: idp.fetch,
    });
    const q = idp.seen.authorize!.searchParams;
    expect(q.get('client_id')).toBe('resmap-owner');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const form = idp.seen.token[0]!;
    expect(form.get('code')).toBe('the-code');
    expect(form.get('client_secret')).toBeNull(); // a public client has none
    const challenge = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
    expect(challenge).toBe(q.get('code_challenge'));
    expect([s.claims.organisation, s.name]).toEqual([
      'company:demo-radar-systems',
      'Demo Radar Systems Owner',
    ]);
  });

  it('refreshes an expired access token', async () => {
    const idp = fakeIdp({ expiresIn: 0 });
    const s = await login({
      issuer: ISSUER,
      clientId: 'c',
      openBrowser: browser(idp.seen),
      fetch: idp.fetch,
    });
    expect(claimsOf(await s.accessToken()).n).toBe(2);
    expect(idp.seen.token[1]!.get('grant_type')).toBe('refresh_token');
  });

  it('fails when the identity provider reports an error', async () => {
    const idp = fakeIdp();
    await expect(
      login({
        issuer: ISSUER,
        clientId: 'c',
        openBrowser: browser(idp.seen, (q) => {
          q.delete('code');
          q.set('error', 'access_denied');
        }),
        fetch: idp.fetch,
      }),
    ).rejects.toThrow(/access_denied/);
  });

  it('ignores a callback with someone else’s state, and times out', async () => {
    const idp = fakeIdp();
    await expect(
      login({
        issuer: ISSUER,
        clientId: 'c',
        openBrowser: browser(idp.seen, (q) => q.set('state', 'forged')),
        fetch: idp.fetch,
        timeoutMs: 200,
      }),
    ).rejects.toThrow(/timed out/);
    expect(idp.seen.token).toEqual([]);
  });

  it('returns the claims as issued, for the client to check', async () => {
    const idp = fakeIdp({ organisation: null });
    const s = await login({
      issuer: ISSUER,
      clientId: 'c',
      openBrowser: browser(idp.seen),
      fetch: idp.fetch,
    });
    expect(s.claims.organisation).toBeUndefined();
    expect(s.name).toBe('Demo Radar Systems Owner');
  });
});
