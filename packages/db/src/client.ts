import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Database } from './schema.ts';

// Postgres `date` would otherwise become a JS Date at local midnight, which shifts days
// across time zones. Periods are calendar dates, so keep them as 'YYYY-MM-DD' strings.
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (value) => value);

export function createDb(connectionString: string): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: survivingPool({ connectionString, max: 5 }) }),
  });
}

/**
 * A pool whose idle connections may die (database restart, failover) without taking the
 * process with them. pg reports that as an 'error' event on the pool, and an unhandled
 * 'error' event ends a Node process; the pool drops the connection and opens a new one on
 * the next query, so logging it is enough.
 */
export function survivingPool(config: pg.PoolConfig): pg.Pool {
  const pool = new pg.Pool(config);
  pool.on('error', (err) => {
    console.warn(`idle database connection lost: ${err.message}`);
  });
  return pool;
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
