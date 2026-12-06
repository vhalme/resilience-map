import { sql, type Kysely } from 'kysely';

/**
 * Data requests to owners (SPEC C4, ADR 0005). The signed request and the signed invitation
 * are stored exactly as issued, so anyone can re-check the signatures later. Tenant-owned
 * with row-level security like scenario runs (ADR 0017); append-only for the app role.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE data_request (
      id          uuid PRIMARY KEY,
      tenant      text NOT NULL CHECK (tenant <> ''),
      created_by  text NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now(),
      request     jsonb NOT NULL,
      invitation  jsonb NOT NULL
    )
  `.execute(db);
  await sql`CREATE INDEX data_request_tenant ON data_request (tenant, created_at)`.execute(db);
  await sql`ALTER TABLE data_request ENABLE ROW LEVEL SECURITY`.execute(db);
  await sql`
    CREATE POLICY tenant_isolation ON data_request FOR ALL TO resmap_app
      USING (tenant = current_setting('app.tenant', true))
      WITH CHECK (tenant = current_setting('app.tenant', true))
  `.execute(db);
  await sql`REVOKE ALL ON data_request FROM PUBLIC`.execute(db);
  await sql`GRANT SELECT, INSERT ON data_request TO resmap_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS data_request`.execute(db);
}
