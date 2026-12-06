import { LogoutResponse, Principal } from '@resmap/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, SIGNED_OUT } from './api.ts';

export type Session =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'error'; message: string }
  | { status: 'signed-in'; user: Principal };

/** Who is signed in, from /api/auth/me; becomes signed-out on any 401. */
export function useSession(): { session: Session; signOut: () => Promise<void> } {
  const [session, setSession] = useState<Session>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    api('/api/auth/me', { signal: controller.signal })
      .then(async (res) => {
        if (res.status === 401) return setSession({ status: 'signed-out' });
        if (!res.ok) throw new Error(`The API answered ${res.status}.`);
        const parsed = Principal.safeParse(await res.json());
        if (!parsed.success) throw new Error('The API sent an unexpected user.');
        setSession({ status: 'signed-in', user: parsed.data });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setSession({ status: 'error', message: e instanceof Error ? e.message : 'failed' });
      });
    const onSignedOut = () => setSession({ status: 'signed-out' });
    window.addEventListener(SIGNED_OUT, onSignedOut);
    return () => {
      controller.abort();
      window.removeEventListener(SIGNED_OUT, onSignedOut);
    };
  }, []);

  const signOut = useCallback(async () => {
    const res = await api('/api/auth/logout', { method: 'POST' });
    const parsed = LogoutResponse.safeParse(await res.json().catch(() => null));
    // Keycloak's logout page ends its session too, then returns to the app.
    if (parsed.success) window.location.assign(parsed.data.logoutUrl);
    else setSession({ status: 'signed-out' });
  }, []);

  return { session, signOut };
}
