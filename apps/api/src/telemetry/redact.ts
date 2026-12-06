/**
 * Removes secrets from URLs before they reach logs or traces (ADR 0019). The login callback
 * carries a one-time authorization code and the state in its query; neither belongs in
 * telemetry. The collector removes them again, as a second line.
 */
const SECRET_PARAMS = ['code', 'state', 'session_state', 'nonce', 'id_token_hint'];

export function redactUrl(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const params = url
    .slice(q + 1)
    .split('&')
    .map((p) => {
      const eq = p.indexOf('=');
      const name = decodeURIComponent(eq < 0 ? p : p.slice(0, eq));
      return SECRET_PARAMS.includes(name) ? `${p.slice(0, eq < 0 ? p.length : eq)}=REDACTED` : p;
    });
  return `${url.slice(0, q)}?${params.join('&')}`;
}

/**
 * Rewrites the URL attributes of a span with secrets removed. Used as the request hook of
 * the http and fastify instrumentations.
 */
export function redactSpanUrls(
  span: {
    attributes?: Record<string, unknown>;
    setAttribute(key: string, value: string): unknown;
  },
  url: string | undefined,
): void {
  if (!url?.includes('?')) return;
  const safe = redactUrl(url);
  span.setAttribute('url.path', safe);
  span.setAttribute('url.query', safe.slice(safe.indexOf('?') + 1));
  span.setAttribute('http.target', safe);
}
