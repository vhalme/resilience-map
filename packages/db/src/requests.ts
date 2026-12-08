import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { appendAudit } from './audit.ts';
import type { AggregateTable, Database, DataRequestTable } from './schema.ts';
import { withTenant } from './tenancy.ts';

/** Data requests to owners (SPEC C4): storage, audited, per tenant. */

export type DataRequestRow = Selectable<DataRequestTable> & {
  /** The combination, once both aggregators have reported (PROTOCOL.md 6) */
  aggregate: Selectable<AggregateTable> | null;
};

/** Attaches each request's aggregate, read in the same transaction. */
async function withAggregates(
  trx: Transaction<Database>,
  rows: Selectable<DataRequestTable>[],
): Promise<DataRequestRow[]> {
  if (rows.length === 0) return [];
  const aggregates = await trx
    .selectFrom('aggregate')
    .selectAll()
    .where(
      'request_id',
      'in',
      rows.map((r) => r.id),
    )
    .execute();
  const byId = new Map(aggregates.map((a) => [a.request_id, a]));
  return rows.map((r) => ({ ...r, aggregate: byId.get(r.id) ?? null }));
}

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
  return withTenant(db, tenant, async (trx) => {
    const row = await trx
      .selectFrom('data_request')
      .selectAll()
      .where('id', '=', id)
      .where('tenant', '=', tenant)
      .executeTakeFirst();
    return row ? (await withAggregates(trx, [row]))[0] : undefined;
  });
}

export async function listDataRequests(
  db: Kysely<Database>,
  tenant: string,
): Promise<DataRequestRow[]> {
  return withTenant(db, tenant, async (trx) =>
    withAggregates(
      trx,
      await trx
        .selectFrom('data_request')
        .selectAll()
        .where('tenant', '=', tenant)
        .orderBy('created_at', 'desc')
        .limit(100)
        .execute(),
    ),
  );
}

/**
 * Requests inviting an organisation, across tenants (SPEC C8, ADR 0022 decision 1): the
 * signed request only, never who else was invited.
 */
export async function ownerRequests(
  db: Kysely<Database>,
  organisation: string,
): Promise<{ id: string; request: unknown }[]> {
  const rows = await sql<{ id: string; request: unknown }>`
    SELECT id, request FROM owner_requests(${organisation})
  `.execute(db);
  return rows.rows;
}
