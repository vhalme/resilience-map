import type { Party, Result } from '@resmap/crypto';
import { OpenRequestsSchema } from './messages.ts';

/**
 * Aggregator A's calls to the API (PROTOCOL.md 7, ADR 0020 decision 1). A opens every
 * connection: the API never calls in. It signs in with OAuth 2.0 client credentials as the
 * Keycloak service account `aggregator-a` or `aggregator-b`, whose only role is `aggregator`.
 */

export interface OpenItem {
  request: unknown;
  invitation: unknown;
  received: Party[];
}

export type PostOutcome =
  | { kind: 'accepted' }
  /** The API already has this party's result: posted before, the answer lost */
  | { kind: 'duplicate' }
  | { kind: 'refused'; status: number; error: string };

export interface ApiClient {
  openRequests(): Promise<OpenItem[]>;
  postResult(result: Result): Promise<PostOutcome>;
}

export function httpApiClient(p: {
  apiUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}): ApiClient {
  const doFetch = p.fetch ?? fetch;
  let token: { value: string; until: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && Date.now() < token.until) return token.value;
    const res = await doFetch(p.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: p.clientId,
        client_secret: p.clientSecret,
      }),
    });
    if (!res.ok) throw new Error(`token request failed: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    // Renew half a minute early, so a token never expires on its way to the API
    token = { value: body.access_token, until: Date.now() + (body.expires_in - 30) * 1000 };
    return token.value;
  }

  /** One retry with a fresh token if the API says the old one is no good. */
  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(new URL(path, p.apiUrl), {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${await accessToken()}` },
      });
      if (res.status !== 401 || attempt > 0) return res;
      token = null;
    }
  }

  return {
    async openRequests() {
      const res = await call('/api/aggregation/requests');
      if (!res.ok) throw new Error(`GET /api/aggregation/requests: ${res.status}`);
      return OpenRequestsSchema.parse(await res.json()).items;
    },

    async postResult(result) {
      const res = await call('/api/aggregation/results', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(result),
      });
      if (res.status === 202) return { kind: 'accepted' };
      if (res.status === 409) return { kind: 'duplicate' };
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { kind: 'refused', status: res.status, error: body.error ?? res.statusText };
    },
  };
}
