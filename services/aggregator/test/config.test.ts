import { describe, expect, it } from 'vitest';
import { httpApiClient } from '../src/api-client.ts';
import { configFromEnv } from '../src/config.ts';
import { tv, vectorEnv } from './support/vectors.ts';

describe('starting an aggregator', () => {
  it('starts with the keys the aggregator list names', () => {
    const c = configFromEnv(vectorEnv('A'), 'A');
    expect(c.governmentPubs.has(tv.keys.government.kid)).toBe(true);
  });

  it('refuses to start with keys the list does not name', () => {
    // B's signing key in A's place: every result would be refused after the deadline
    const env = { ...vectorEnv('A'), AGGREGATOR_A_SIGN_SEED: tv.keys.aggregators.B.sign_seed };
    expect(() => configFromEnv(env, 'A')).toThrow(/signing key\(s\) do not match/);
    const peer = {
      ...vectorEnv('A'),
      AGGREGATOR_A_PEER_PRIVATE: tv.keys.aggregators.B.peer_private,
    };
    expect(() => configFromEnv(peer, 'A')).toThrow(/peer/);
  });

  it('gives B the listed certification key, and A none', () => {
    expect(configFromEnv(vectorEnv('B'), 'B').certification?.kid).toBe(tv.keys.certification.kid);
    expect(configFromEnv(vectorEnv('A'), 'A').certification).toBeUndefined();
    const wrong = { ...vectorEnv('B'), CERTIFICATION_SEED: tv.keys.government.seed };
    expect(() => configFromEnv(wrong, 'B')).toThrow(/certification/);
  });

  it('refuses to start serving nobody', () => {
    const env = { ...vectorEnv('A'), GOVERNMENT_PUBLIC_KEYS: '{}' };
    expect(() => configFromEnv(env, 'A')).toThrow(/serves nobody/);
  });
});

describe('the API client', () => {
  it('signs in once with client credentials, and again after a 401', async () => {
    const calls: string[] = [];
    let tokens = 0;
    let rejectNext = false;
    const fetch = (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? 'GET'} ${u}`);
      if (u.endsWith('/token')) {
        expect((init?.body as URLSearchParams).get('grant_type')).toBe('client_credentials');
        return Promise.resolve(Response.json({ access_token: `t${++tokens}`, expires_in: 300 }));
      }
      const auth = new Headers(init?.headers).get('authorization');
      if (rejectNext) {
        rejectNext = false;
        return Promise.resolve(new Response(null, { status: 401 }));
      }
      if (u.endsWith('/results'))
        return Promise.resolve(new Response(null, { status: auth === 'Bearer t2' ? 409 : 202 }));
      return Promise.resolve(Response.json({ items: [] }));
    };
    const api = httpApiClient({
      apiUrl: 'http://api.test',
      tokenUrl: 'http://kc.test/token',
      clientId: 'aggregator-a',
      clientSecret: 's',
      fetch: fetch as typeof globalThis.fetch,
    });

    expect(await api.openRequests()).toEqual([]);
    expect(await api.openRequests()).toEqual([]);
    expect(tokens).toBe(1);

    rejectNext = true;
    expect(await api.postResult(tv.expected.results.A)).toEqual({ kind: 'duplicate' });
    expect(tokens).toBe(2);
    expect(calls.filter((c) => c.endsWith('/token'))).toHaveLength(2);
  });
});
