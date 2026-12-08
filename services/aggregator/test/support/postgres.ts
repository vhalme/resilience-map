import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { createDb, migrateToLatest, type AggregatorDatabase } from '../../src/postgres/db.ts';

/**
 * Aggregator A's own Postgres (AGGREGATOR_A_DATABASE_URL), never the API's. Each call gets a
 * fresh schema, so runs never see each other's rows; the tests skip without the variable,
 * except in CI, which must run them.
 */
export const pgUrl = process.env.AGGREGATOR_A_DATABASE_URL;
if (!pgUrl && process.env.CI) throw new Error('CI must run the aggregator A database tests');

export async function freshDb(): Promise<{
  db: Kysely<AggregatorDatabase>;
  drop: () => Promise<void>;
}> {
  const schema = `test_${randomUUID().slice(0, 8)}`;
  const admin = createDb(pgUrl!);
  await sql`CREATE SCHEMA ${sql.id(schema)}`.execute(admin);
  const db = createDb(pgUrl!, schema);
  await migrateToLatest(db, schema);
  return {
    db,
    drop: async () => {
      await db.destroy();
      await sql`DROP SCHEMA ${sql.id(schema)} CASCADE`.execute(admin);
      await admin.destroy();
    },
  };
}

export const silent = { info: () => {}, warn: () => {}, error: () => {} };
