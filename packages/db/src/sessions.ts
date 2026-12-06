import type { Kysely, Selectable } from 'kysely';
import type { AuthLoginTable, AuthSessionTable, Database } from './schema.ts';

/** Storage for pending logins and sessions (ADR 0016). Ids arrive already hashed. */

export type AuthLogin = Selectable<AuthLoginTable>;
export type AuthSession = Selectable<AuthSessionTable>;

export async function insertLogin(db: Kysely<Database>, login: AuthLogin): Promise<void> {
  await db.insertInto('auth_login').values(login).execute();
}

/** Returns the pending login and deletes it: a login can be completed once. */
export async function takeLogin(
  db: Kysely<Database>,
  idHash: string,
): Promise<AuthLogin | undefined> {
  const row = await db
    .deleteFrom('auth_login')
    .where('id_hash', '=', idHash)
    .returningAll()
    .executeTakeFirst();
  return row && row.expires_at > new Date() ? row : undefined;
}

export async function insertSession(
  db: Kysely<Database>,
  session: Omit<AuthSession, 'created_at'>,
): Promise<void> {
  await db
    .insertInto('auth_session')
    .values({ ...session, principal: JSON.stringify(session.principal) })
    .execute();
}

export async function getSession(
  db: Kysely<Database>,
  idHash: string,
): Promise<AuthSession | undefined> {
  return db
    .selectFrom('auth_session')
    .selectAll()
    .where('id_hash', '=', idHash)
    .where('expires_at', '>', new Date())
    .executeTakeFirst();
}

export async function updateSessionTokens(
  db: Kysely<Database>,
  idHash: string,
  t: Pick<
    AuthSession,
    'principal' | 'access_token' | 'refresh_token' | 'access_expires_at' | 'expires_at'
  >,
): Promise<void> {
  await db
    .updateTable('auth_session')
    .set({ ...t, principal: JSON.stringify(t.principal) })
    .where('id_hash', '=', idHash)
    .execute();
}

export async function deleteSession(db: Kysely<Database>, idHash: string): Promise<void> {
  await db.deleteFrom('auth_session').where('id_hash', '=', idHash).execute();
}

/** Removes expired logins and sessions; returns how many rows went. */
export async function purgeExpiredAuth(db: Kysely<Database>): Promise<number> {
  const now = new Date();
  const a = await db.deleteFrom('auth_login').where('expires_at', '<=', now).executeTakeFirst();
  const b = await db.deleteFrom('auth_session').where('expires_at', '<=', now).executeTakeFirst();
  return Number(a.numDeletedRows) + Number(b.numDeletedRows);
}
