import type { AuthLogin, AuthSession } from '@resmap/db';

/** Pending logins and sessions, keyed by the hash of the cookie id (ADR 0016). */
export interface SessionStore {
  insertLogin(login: AuthLogin): Promise<void>;
  /** Returns the pending login and removes it: each can be completed once */
  takeLogin(idHash: string): Promise<AuthLogin | undefined>;
  insertSession(session: Omit<AuthSession, 'created_at'>): Promise<void>;
  /** An unexpired session, or nothing */
  getSession(idHash: string): Promise<AuthSession | undefined>;
  updateSessionTokens(
    idHash: string,
    t: Pick<
      AuthSession,
      'principal' | 'access_token' | 'refresh_token' | 'access_expires_at' | 'expires_at'
    >,
  ): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
}
