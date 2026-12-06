import { sql, type Kysely, type Selectable } from 'kysely';
import { appendAudit } from './audit.ts';
import type { Database, DataRequestTable } from './schema.ts';
import { withTenant } from './tenancy.ts';

/** Data requests to owners (SPEC C4): storage, audited, per tenant. */

export type DataRequestRow = Selectable<DataRequestTable>;

/**
 * Organisations in a target group `group:<country>:<material>[:<sector>]`: the companies
 * owning sites in that country that consume or produce the material (in the sector).
 * Sorted, as the protocol's invitation lists them.
 */
export async function targetGroupOwners(db: Kysely<Database>, group: string): Promise<string[]> {
  const m = /^group:([A-Z]{2}):([a-z0-9_]+)(?::([a-z0-9_]+))?$/.exec(group);
  if (!m) return [];
  const [, country, material, sector] = m;
  const rows = await sql<{ company_id: string }>`
    SELECT DISTINCT n.company_id
    FROM node n JOIN site_material sm ON sm.site_id = n.id
    WHERE n.kind = 'site' AND n.country = ${country} AND sm.material_id = ${material}
      AND n.company_id IS NOT NULL
      AND (${sector ?? null}::text IS NULL OR n.sector_id = ${sector ?? null})
    ORDER BY n.company_id
  `.execute(db);
  return rows.rows.map((r) => r.company_id);
}

/** Stores a signed request and its invitation, and audits it in the same transaction. */
export async function insertDataRequest(
  db: Kysely<Database>,
  r: {
    id: string;
    tenant: string;
    createdBy: string;
    request: unknown;
    invitation: unknown;
    /** What the audit row records: never the invited organisations (SPEC C5) */
    audit: Record<string, unknown>;
  },
): Promise<void> {
  await withTenant(db, r.tenant, async (trx) => {
    await trx
      .insertInto('data_request')
      .values({
        id: r.id,
        tenant: r.tenant,
        created_by: r.createdBy,
        request: JSON.stringify(r.request),
        invitation: JSON.stringify(r.invitation),
      })
      .execute();
    await appendAudit(trx, r.tenant, {
      userId: r.createdBy,
      action: 'request.create',
      params: r.audit,
    });
  });
}

export async function getDataRequest(
  db: Kysely<Database>,
  id: string,
  tenant: string,
): Promise<DataRequestRow | undefined> {
  return withTenant(db, tenant, (trx) =>
    trx
      .selectFrom('data_request')
      .selectAll()
      .where('id', '=', id)
      .where('tenant', '=', tenant)
      .executeTakeFirst(),
  );
}

export async function listDataRequests(
  db: Kysely<Database>,
  tenant: string,
): Promise<DataRequestRow[]> {
  return withTenant(db, tenant, (trx) =>
    trx
      .selectFrom('data_request')
      .selectAll()
      .where('tenant', '=', tenant)
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute(),
  );
}
