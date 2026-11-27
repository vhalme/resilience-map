import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Database } from './schema.ts';

// Postgres `date` would otherwise become a JS Date at local midnight, which shifts days
// across time zones. Periods are calendar dates, so keep them as 'YYYY-MM-DD' strings.
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (value) => value);

export function createDb(connectionString: string): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: 5 }) }),
  });
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
