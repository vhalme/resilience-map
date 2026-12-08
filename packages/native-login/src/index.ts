import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';

/**
 * Login for desktop and command-line clients (ADR 0022 decision 2, ADR 0024 decision 2):
 * OAuth 2.0 for native apps (RFC 8252).
 * The system browser does the login, so the app never sees the password; the code comes
 * back to a one-off listener on the loopback address, at a port the system picks; PKCE
 * (RFC 7636) binds it to this app, which as a public client has no secret to prove it.
 *
 * Plain Node with the browser opener and fetch passed in, so it is testable without
 * Electron. It says who signed in (the token's claims); what a client requires of that
 * (an organisation for the owner client, a tenant for the MCP server) is the client's own
 * check.
 */

export interface Session {
  /** The first access token's claims, as the identity provider issued them */
  claims: Record<string, unknown>;
  /** A display name: the name claim, the username, or the subject */
  name: string;
  /** A valid access token, refreshed when it is about to expire */
  accessToken(): Promise<string>;
}

interface Endpoints {
  authorization_endpoint: string;
  token_endpoint: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

const b64url = (b: Buffer) => b.toString('base64url');

/** The access token's claims. The API verifies the token; the app only reads who it is. */
export function claimsOf(accessToken: string): Record<string, unknown> {
  const payload = accessToken.split('.')[1];
  if (!payload) throw new Error('not a JWT');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

export async function login(p: {
  issuer: string;
  clientId: string;
  openBrowser: (url: string) => Promise<void>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): Promise<Session> {
  const doFetch = p.fetch ?? fetch;
  const discovery = await doFetch(`${p.issuer}/.well-known/openid-configuration`);
  if (!discovery.ok) throw new Error(`identity provider unreachable (${discovery.status})`);
  const ep = (await discovery.json()) as Endpoints;

  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));

  const { server, redirectUri, code } = await listenForCode(state, p.timeoutMs ?? 5 * 60_000);
  try {
    const url = new URL(ep.authorization_endpoint);
    url.search = new URLSearchParams({
      client_id: p.clientId,
      response_type: 'code',
      scope: 'openid',
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    }).toString();
    await p.openBrowser(url.toString());
    const tokens = await exchange(doFetch, ep.token_endpoint, {
      grant_type: 'authorization_code',
      client_id: p.clientId,
      code: await code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    return sessionFrom(doFetch, ep.token_endpoint, p.clientId, tokens);
  } finally {
    server.close();
  }
}

/** A one-off listener on 127.0.0.1 that resolves with the code for our `state`. */
async function listenForCode(
  state: string,
  timeoutMs: number,
): Promise<{ server: Server; redirectUri: string; code: Promise<string> }> {
  let settle!: { resolve: (c: string) => void; reject: (e: Error) => void };
  const code = new Promise<string>((resolve, reject) => (settle = { resolve, reject }));
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/callback') {
      res.writeHead(404).end();
      return;
    }
    const page = (msg: string) =>
      res
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'",
        })
        .end(`<!doctype html><title>Resilience Map</title><p>${msg}</p>`);
    if (url.searchParams.get('state') !== state) {
      page('This sign-in was not started by the app. You can close this window.');
      return; // keep waiting for the real one
    }
    const error = url.searchParams.get('error');
    const c = url.searchParams.get('code');
    if (error || !c) {
      page('Sign-in failed. You can close this window and try again in the app.');
      settle.reject(new Error(`sign-in failed: ${error ?? 'no code'}`));
      return;
    }
    page('Signed in. You can close this window and return to the app.');
    settle.resolve(c);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const timer = setTimeout(() => settle.reject(new Error('sign-in timed out')), timeoutMs);
  void code.finally(() => clearTimeout(timer)).catch(() => {});
  return { server, redirectUri: `http://127.0.0.1:${port}/callback`, code };
}

async function exchange(
  doFetch: typeof fetch,
  tokenEndpoint: string,
  form: Record<string, string>,
): Promise<TokenResponse> {
  const res = await doFetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  });
  if (!res.ok) throw new Error(`token request refused (${res.status})`);
  return (await res.json()) as TokenResponse;
}

function sessionFrom(
  doFetch: typeof fetch,
  tokenEndpoint: string,
  clientId: string,
  first: TokenResponse,
): Session {
  const claims = claimsOf(first.access_token);
  let current = first;
  let until = Date.now() + (first.expires_in - 30) * 1000;
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    claims,
    name: text(claims.name) ?? text(claims.preferred_username) ?? text(claims.sub) ?? 'unknown',
    async accessToken() {
      if (Date.now() < until) return current.access_token;
      if (!current.refresh_token) throw new Error('signed out: sign in again');
      current = await exchange(doFetch, tokenEndpoint, {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: current.refresh_token,
      });
      until = Date.now() + (current.expires_in - 30) * 1000;
      return current.access_token;
    },
  };
}
