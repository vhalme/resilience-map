import type { Kysely } from 'kysely';
import { createDb, requireEnv } from '../client.ts';
import { ensureAppLogin, migrateToLatest } from '../migrate.ts';

// Runs as the database owner (DATABASE_URL_OWNER). Creates the API's login role from
// APP_DB_USER / APP_DB_PASSWORD so the API itself never connects with owner rights.
const db = createDb(requireEnv('DATABASE_URL_OWNER')) as unknown as Kysely<unknown>;
try {
  const applied = await migrateToLatest(db);
  console.log(applied.length ? `applied: ${applied.join(', ')}` : 'schema up to date');
  await ensureAppLogin(db, requireEnv('APP_DB_USER'), requireEnv('APP_DB_PASSWORD'));
  console.log('app login role ready');
} finally {
  await db.destroy();
}
