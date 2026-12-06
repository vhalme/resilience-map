import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from './schema.ts';

/**
 * Runs `fn` in one transaction with the tenant set for row-level security (ADR 0017).
 * The setting is transaction-local, so the pooled connection forgets it on commit or
 * rollback and the next request on it starts with no tenant.
 */
export async function withTenant<T>(
  db: Kysely<Database>,
  tenant: string,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  if (!tenant) throw new Error('a tenant is required');
  return db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant', ${tenant}, true)`.execute(trx);
    return fn(trx);
  });
}
