import { sql, type Kysely } from 'kysely';

/**
 * Server-side login state for the web app (ADR 0016, backend for frontend).
 *
 * `auth_login` holds one pending login (PKCE verifier, state, nonce) for at most ten
 * minutes. `auth_session` holds a logged-in session and its tokens. Both are keyed by the
 * SHA-256 of the random id in the cookie, so a copy of the table does not yield cookies that
 * work. Tokens are stored in plain text in the PoC; production would encrypt them with a
 * key from the secret store.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE auth_login (
      id_hash       text PRIMARY KEY,
      state         text NOT NULL,
      nonce         text NOT NULL,
      code_verifier text NOT NULL,
      return_to     text NOT NULL,
      expires_at    timestamptz NOT NULL
    )
  `.execute(db);
  await sql`
    CREATE TABLE auth_session (
      id_hash           text PRIMARY KEY,
      user_id           text NOT NULL,
      tenant            text,
      principal         jsonb NOT NULL,
      access_token      text NOT NULL,
      refresh_token     text,
      id_token          text,
      access_expires_at timestamptz NOT NULL,
      expires_at        timestamptz NOT NULL,
      created_at        timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`CREATE INDEX auth_session_expires ON auth_session (expires_at)`.execute(db);
  for (const table of ['auth_login', 'auth_session']) {
    await sql`REVOKE ALL ON ${sql.table(table)} FROM PUBLIC`.execute(db);
    await sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ${sql.table(table)} TO resmap_app`.execute(
      db,
    );
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS auth_session`.execute(db);
  await sql`DROP TABLE IF EXISTS auth_login`.execute(db);
}
