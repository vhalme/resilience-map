import { describe, expect, it } from 'vitest';
import { redactSpanUrls, redactUrl } from '../src/telemetry/redact.ts';

describe('redacting URLs for telemetry (ADR 0019)', () => {
  it('hides the login callback’s code and state, keeps the rest', () => {
    expect(
      redactUrl('/api/auth/callback?state=s1&session_state=x&iss=http%3A%2F%2Fkc&code=c1'),
    ).toBe(
      '/api/auth/callback?state=REDACTED&session_state=REDACTED&iss=http%3A%2F%2Fkc&code=REDACTED',
    );
  });
  it('leaves ordinary URLs alone', () => {
    expect(redactUrl('/api/network?node=market%3ADE%3Agallium&month=2026-09')).toBe(
      '/api/network?node=market%3ADE%3Agallium&month=2026-09',
    );
    expect(redactUrl('/api/health')).toBe('/api/health');
  });

  it('overwrites every URL attribute a span may carry', () => {
    const attrs: Record<string, string> = { 'url.path': '/api/auth/callback?code=c1&state=s1' };
    redactSpanUrls(
      { setAttribute: (k, v) => (attrs[k] = v) },
      '/api/auth/callback?code=c1&state=s1',
    );
    expect(JSON.stringify(attrs)).not.toMatch(/c1|s1/);
    expect(attrs['url.path']).toBe('/api/auth/callback?code=REDACTED&state=REDACTED');
  });
});
