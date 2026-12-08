import { sql, type Kysely } from 'kysely';

/**
 * The owner inbox (SPEC C8, ADR 0022 decision 1): the signed requests whose invitation
 * includes one organisation, across tenants, through one narrow function (row-level
 * security stays on data_request for everything else). It returns the request only, never
 * the invitation, so an owner does not learn who else was asked; requests whose deadline
 * passed more than 30 days ago drop out.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE FUNCTION owner_requests(p_organisation text)
    RETURNS TABLE (id uuid, request jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT r.id, r.request
      FROM data_request r
      WHERE r.invitation -> 'owner_ids' ? p_organisation
        AND (r.request ->> 'deadline')::timestamptz > now() - interval '30 days'
      ORDER BY (r.request ->> 'deadline')::timestamptz, r.id
    $$
  `.execute(db);
  await sql`REVOKE ALL ON FUNCTION owner_requests(text) FROM PUBLIC`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION owner_requests(text) TO resmap_app`.execute(db);
}
