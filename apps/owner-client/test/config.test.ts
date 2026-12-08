import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { configFrom, configFromEnv } from '../src/main/config.ts';

const tv = JSON.parse(
  readFileSync(new URL('../../../protocol/test-vectors/v1.json', import.meta.url), 'utf8'),
) as { aggregator_list: unknown; keys: { government: { public: string; kid: string } } };

const file = {
  apiUrl: 'http://localhost:3000',
  issuer: 'http://localhost:8180/realms/resmap',
  aggregatorUrls: { A: 'http://localhost:3201', B: 'http://localhost:3202' },
  aggregatorList: tv.aggregator_list,
  governmentKeys: {
    t: { organisation: 'Demo economy ministry (synthetic)', pub: tv.keys.government.public },
  },
};

describe('owner client configuration (what it pins)', () => {
  it('reads the list and the government keys, by kid', () => {
    const c = configFrom(file as never);
    expect(c.governmentPubs.get(tv.keys.government.kid)?.organisation).toMatch(/ministry/);
    expect(c.clientId).toBe('resmap-owner');
  });

  it('refuses to start answering nobody, or without a list', () => {
    expect(() => configFrom({ ...file, governmentKeys: {} } as never)).toThrow(/nobody/);
    expect(() => configFromEnv({})).toThrow(/AGGREGATOR_LIST/);
  });
});
