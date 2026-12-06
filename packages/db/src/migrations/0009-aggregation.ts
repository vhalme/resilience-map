import { sql, type Kysely } from 'kysely';

/**
 * Aggregation results and combined aggregates (SPEC C4, PROTOCOL.md 6, ADR 0020).
 *
 * `aggregation_result` keeps each aggregator's signed result exactly as received, so anyone
 * can re-check it. `aggregate` is the API's combination: a total and a count, or why there
 * is none. Neither holds an individual answer: a party's sum on its own is uniformly random.
 * Both are tenant-owned with row-level security, append-only for the app role.
 *
 * Aggregators serve every tenant, but carry no tenant of their own. Two SECURITY DEFINER
 * functions give them exactly what they need across tenants, and nothing else: the open
 * requests with their invitations, and the tenant a request belongs to (so the result is
 * then written under that tenant, with RLS on).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE aggregation_result (
      request_id  uuid NOT NULL REFERENCES data_request (id),
      party       text NOT NULL CHECK (party IN ('A', 'B')),
      tenant      text NOT NULL CHECK (tenant <> ''),
      received_at timestamptz NOT NULL DEFAULT now(),
      result      jsonb NOT NULL,
      PRIMARY KEY (request_id, party)
    )
  `.execute(db);
  await sql`
    CREATE TABLE aggregate (
      request_id  uuid PRIMARY KEY REFERENCES data_request (id),
      tenant      text NOT NULL CHECK (tenant <> ''),
      status      text NOT NULL
                  CHECK (status IN ('ok', 'suppressed', 'inconsistent', 'rejected', 'invalid')),
      -- decimal strings: exact, as the protocol computes them
      value       text,
      count       text,
      reason      text,
      combined_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((status = 'ok') = (value IS NOT NULL))
    )
  `.execute(db);
  for (const table of ['aggregation_result', 'aggregate']) {
    await sql`ALTER TABLE ${sql.table(table)} ENABLE ROW LEVEL SECURITY`.execute(db);
    await sql`
      CREATE POLICY tenant_isolation ON ${sql.table(table)} FOR ALL TO resmap_app
        USING (tenant = current_setting('app.tenant', true))
        WITH CHECK (tenant = current_setting('app.tenant', true))
    `.execute(db);
    await sql`REVOKE ALL ON ${sql.table(table)} FROM PUBLIC`.execute(db);
    await sql`GRANT SELECT, INSERT ON ${sql.table(table)} TO resmap_app`.execute(db);
  }

  // Requests not yet combined, issued within the last 120 days (deadlines are at most 90
  // days ahead), with the parties whose results have arrived.
  await sql`
    CREATE FUNCTION aggregation_open_requests()
    RETURNS TABLE (id uuid, request jsonb, invitation jsonb, received text[])
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT r.id, r.request, r.invitation,
             COALESCE(array_agg(ar.party ORDER BY ar.party)
                      FILTER (WHERE ar.party IS NOT NULL), '{}')
      FROM data_request r
      LEFT JOIN aggregation_result ar ON ar.request_id = r.id
      WHERE NOT EXISTS (SELECT 1 FROM aggregate a WHERE a.request_id = r.id)
        AND r.created_at > now() - interval '120 days'
      GROUP BY r.id
      ORDER BY r.created_at
    $$
  `.execute(db);
  await sql`
    CREATE FUNCTION aggregation_request_tenant(p_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT tenant FROM data_request WHERE id = p_id
    $$
  `.execute(db);
  for (const fn of ['aggregation_open_requests()', 'aggregation_request_tenant(uuid)']) {
    await sql.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`).execute(db);
    await sql.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO resmap_app`).execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS aggregation_request_tenant(uuid)`.execute(db);
  await sql`DROP FUNCTION IF EXISTS aggregation_open_requests()`.execute(db);
  await sql`DROP TABLE IF EXISTS aggregate`.execute(db);
  await sql`DROP TABLE IF EXISTS aggregation_result`.execute(db);
}
