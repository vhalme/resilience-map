import { sql, type Kysely } from 'kysely';

/**
 * Tenants and row-level security (ADR 0017).
 *
 * A scenario run belongs to the government body whose analyst ran it. The API sets the
 * tenant for each transaction (`set_config('app.tenant', …, true)`), and the policy lets the
 * app role see and add only that tenant's rows. With no tenant set, it sees none.
 *
 * `current_setting('app.tenant', true)` gives NULL when the setting was never made on a
 * connection, but '' on a pooled connection after an earlier transaction-local setting
 * ended. Neither matches a row: NULL never compares equal, and the CHECK below forbids an
 * empty tenant.
 *
 * The app role does not own the table, so it cannot bypass the policy. The owner (used for
 * migrations and seeding) can; that is the operator, and their actions are not the app's.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE scenario_run ADD COLUMN tenant text`.execute(db);
  // Runs stored before tenants existed (ADR 0017, decision 5)
  await sql`UPDATE scenario_run SET tenant = 'demo' WHERE tenant IS NULL`.execute(db);
  await sql`ALTER TABLE scenario_run ALTER COLUMN tenant SET NOT NULL`.execute(db);
  await sql`
    ALTER TABLE scenario_run ADD CONSTRAINT scenario_run_tenant_not_empty CHECK (tenant <> '')
  `.execute(db);
  await sql`CREATE INDEX scenario_run_tenant ON scenario_run (tenant, created_at)`.execute(db);

  await sql`ALTER TABLE scenario_run ENABLE ROW LEVEL SECURITY`.execute(db);
  await sql`
    CREATE POLICY tenant_isolation ON scenario_run
      FOR ALL TO resmap_app
      USING (tenant = current_setting('app.tenant', true))
      WITH CHECK (tenant = current_setting('app.tenant', true))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP POLICY IF EXISTS tenant_isolation ON scenario_run`.execute(db);
  await sql`ALTER TABLE scenario_run DISABLE ROW LEVEL SECURITY`.execute(db);
  await sql`DROP INDEX IF EXISTS scenario_run_tenant`.execute(db);
  await sql`ALTER TABLE scenario_run DROP COLUMN IF EXISTS tenant`.execute(db);
}
