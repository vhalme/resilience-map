import { sql, type Kysely } from 'kysely';

/**
 * Scenario runs (SPEC 4.8, principle 7). A run stores everything needed to compute it
 * again: the as-of date (which vintages it used), the engine version and the assumptions.
 * The result is stored as JSON on the run (PoC; at national scale, a series table).
 * Append-only: the application role may insert and read, never change a run.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE scenario_run (
      id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      created_at     timestamptz NOT NULL DEFAULT now(),
      created_by     text,
      as_of          timestamptz NOT NULL,
      engine_version text NOT NULL,
      assumptions    jsonb NOT NULL,
      result         jsonb NOT NULL
    )
  `.execute(db);
  await sql`REVOKE ALL ON scenario_run FROM PUBLIC`.execute(db);
  await sql`GRANT SELECT, INSERT ON scenario_run TO resmap_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS scenario_run`.execute(db);
}
