import { sql, type Kysely } from 'kysely';
import { Migrator, type Migration } from 'kysely/migration';
import * as m0001 from './migrations/0001-evidence.ts';
import * as m0002 from './migrations/0002-idempotent-append.ts';
import * as m0003 from './migrations/0003-graph.ts';
import * as m0004 from './migrations/0004-scenario-runs.ts';
import * as m0005 from './migrations/0005-auth-sessions.ts';
import * as m0006 from './migrations/0006-tenants.ts';
import * as m0007 from './migrations/0007-audit-log.ts';
import * as m0008 from './migrations/0008-data-requests.ts';
import * as m0009 from './migrations/0009-aggregation.ts';
import * as m0010 from './migrations/0010-external-observations.ts';
import * as m0011 from './migrations/0011-owner-inbox.ts';
import * as m0012 from './migrations/0012-news-alerts.ts';

// Listed explicitly (not read from disk) so the set of migrations is reviewable and typed.
const migrations: Record<string, Migration> = {
  '0001-evidence': m0001,
  '0002-idempotent-append': m0002,
  '0003-graph': m0003,
  '0004-scenario-runs': m0004,
  '0005-auth-sessions': m0005,
  '0006-tenants': m0006,
  '0007-audit-log': m0007,
  '0008-data-requests': m0008,
  '0009-aggregation': m0009,
  '0010-external-observations': m0010,
  '0011-owner-inbox': m0011,
  '0012-news-alerts': m0012,
};

export async function migrateToLatest(db: Kysely<unknown>): Promise<string[]> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(migrations) },
  });
  const { error, results } = await migrator.migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error(JSON.stringify(error));
  return (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName);
}

/**
 * Creates (or updates the password of) the login role the API connects as. It is a member
 * of `resmap_app`, so it gets exactly that role's grants. Kept out of the migrations so no
 * password ever lives in them.
 */
export async function ensureAppLogin(db: Kysely<unknown>, user: string, password: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(user)) throw new Error(`invalid role name: ${user}`);
  const exists = await sql<{
    n: number;
  }>`SELECT 1 AS n FROM pg_roles WHERE rolname = ${user}`.execute(db);
  const verb = exists.rows.length > 0 ? sql`ALTER ROLE` : sql`CREATE ROLE`;
  await sql`${verb} ${sql.id(user)} LOGIN PASSWORD ${sql.lit(password)}`.execute(db);
  await sql`GRANT resmap_app TO ${sql.id(user)}`.execute(db);
}
