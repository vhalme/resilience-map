import { CSRF_HEADER } from '@resmap/shared';

/**
 * Every call to the API goes through here (ADR 0016). The browser sends the session cookie
 * by itself; this adds the CSRF header to requests that change state, and tells the app
 * when the session has gone (401), so it can offer to sign in again.
 */
export const SIGNED_OUT = 'resmap:signed-out';

export async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== 'GET' && method !== 'HEAD') headers.set(CSRF_HEADER, '1');
  const res = await fetch(url, { ...init, headers, credentials: 'same-origin' });
  if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  return res;
}

/** Where "Sign in" goes: the API starts the login and brings the user back here. */
export function signInHref(): string {
  const here = window.location.pathname + window.location.hash;
  return `/api/auth/login?returnTo=${encodeURIComponent(here)}`;
}
