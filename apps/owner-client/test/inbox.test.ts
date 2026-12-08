import { describe, expect, it } from 'vitest';
import { check } from '../src/main/inbox.ts';
import { config, tv } from './support.ts';

// SPEC C8 / PROTOCOL.md 5.1: the client refuses what the test vectors say an owner must.

const BEFORE = new Date('2026-12-10T00:00:00Z');

describe('checking a request before showing it', () => {
  it.each(tv.request_cases)('$name', (c) => {
    const { item, request } = check(c.request, config, BEFORE);
    if (c.expected.owner === 'ok') {
      expect(item.refused).toBeNull();
      expect(request).not.toBeNull();
    } else {
      expect(item.refused).not.toBeNull();
      expect(request).toBeNull(); // never answerable
    }
  });

  it('names the issuer by the key it pins, and shows what the request fixes', () => {
    const { item } = check(tv.request, config, BEFORE);
    expect(item).toMatchObject({
      issuer: 'Demo economy ministry (synthetic)',
      unit: 'kg',
      maxValue: '100000',
      decimals: 3,
      kMin: '5',
      legalBasis: 'voluntary',
      open: true,
    });
  });

  it('a closed request is shown but not answerable', () => {
    expect(check(tv.request, config, new Date('2026-12-21T00:00:00Z')).item.open).toBe(false);
  });

  it('refuses a request whose signature was removed or emptied (SPEC C4)', () => {
    const { signature: _dropped, ...unsigned } = tv.request;
    for (const r of [unsigned, { ...unsigned, signature: '' }]) {
      const { item, request } = check(r, config, BEFORE);
      expect(item.refused).not.toBeNull();
      expect(request).toBeNull();
    }
  });

  it('refuses what is not a request at all', () => {
    expect(check({ hello: 'world' }, config, BEFORE).item.refused).toMatch(/not a request/i);
  });
});
