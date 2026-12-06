import { sql, type Kysely, type Selectable } from 'kysely';
import { appendAudit } from './audit.ts';
import type { AggregateStatus, AggregateTable, Database } from './schema.ts';
import { withTenant } from './tenancy.ts';

/**
 * Aggregation (SPEC C4, PROTOCOL.md 6-7, ADR 0020): what the aggregators collect, the
 * results they post, and the API's combination. This module stores and audits; the
 * protocol checks (signatures, k, range) are the caller's, through `decide`.
 */

export type AggregateRow = Selectable<AggregateTable>;

export interface OpenRequest {
  id: string;
  request: unknown;
  invitation: unknown;
  /** Parties whose results have arrived */
  received: ('A' | 'B')[];
}

/** Requests still waiting for a combination, across tenants (aggregators serve them all). */
export async function openAggregationRequests(db: Kysely<Database>): Promise<OpenRequest[]> {
  const rows = await sql<OpenRequest>`SELECT * FROM aggregation_open_requests()`.execute(db);
  return rows.rows;
}

/** The combination the caller computes once both results are in. */
export interface Combination {
  status: AggregateStatus;
  value: string | null;
  count: string | null;
  reason: string | null;
}

export type RecordOutcome =
  | { kind: 'unknown_request' }
  | { kind: 'refused'; reason: string }
  | { kind: 'duplicate' }
  | { kind: 'waiting' }
  | { kind: 'combined'; aggregate: AggregateRow };

/**
 * Stores one aggregator's result under the request's tenant and audits it. When the other
 * party's result is already there, `decide` combines the two and the aggregate is stored
 * and audited in the same transaction. A per-request lock makes sure two results arriving
 * together are combined exactly once. `admit` can refuse a result before anything is stored
 * (for example one posted before the deadline).
 */
export async function recordAggregationResult(
  db: Kysely<Database>,
  r: { requestId: string; party: 'A' | 'B'; result: unknown; userId: string; count: string },
  rules: {
    /** Whether a result may be taken now, given the request; a reason if not */
    admit: (request: unknown) => string | null;
    decide: (results: Record<'A' | 'B', unknown>, request: unknown) => Combination;
  },
): Promise<RecordOutcome> {
  const found = await sql<{ tenant: string | null }>`
    SELECT aggregation_request_tenant(${r.requestId}::uuid) AS tenant
  `.execute(db);
  const tenant = found.rows[0]?.tenant;
  if (!tenant) return { kind: 'unknown_request' };

  return withTenant(db, tenant, async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended('aggregation:' || ${r.requestId}, 0))`.execute(
      trx,
    );
    const done = await trx
      .selectFrom('aggregate')
      .select('request_id')
      .where('request_id', '=', r.requestId)
      .executeTakeFirst();
    const existing = await trx
      .selectFrom('aggregation_result')
      .select(['party', 'result'])
      .where('request_id', '=', r.requestId)
      .execute();
    if (done || existing.some((e) => e.party === r.party)) return { kind: 'duplicate' };
    const { request } = await trx
      .selectFrom('data_request')
      .select('request')
      .where('id', '=', r.requestId)
      .executeTakeFirstOrThrow();
    const refusal = rules.admit(request);
    if (refusal) return { kind: 'refused', reason: refusal };

    await trx
      .insertInto('aggregation_result')
      .values({
        request_id: r.requestId,
        party: r.party,
        tenant,
        result: JSON.stringify(r.result),
      })
      .execute();
    await appendAudit(trx, tenant, {
      userId: r.userId,
      action: 'aggregation.result',
      params: { requestId: r.requestId, party: r.party, count: r.count },
    });

    const other = existing.find((e) => e.party !== r.party);
    if (!other) return { kind: 'waiting' };

    const results = { [r.party]: r.result, [other.party]: other.result } as Record<
      'A' | 'B',
      unknown
    >;
    const c = rules.decide(results, request);
    const aggregate = await trx
      .insertInto('aggregate')
      .values({ request_id: r.requestId, tenant, ...c })
      .returningAll()
      .executeTakeFirstOrThrow();
    await appendAudit(trx, tenant, {
      userId: r.userId,
      action: 'aggregation.combine',
      params: { requestId: r.requestId, status: c.status, count: c.count, value: c.value },
    });
    return { kind: 'combined', aggregate };
  });
}

export async function getAggregate(
  db: Kysely<Database>,
  requestId: string,
  tenant: string,
): Promise<AggregateRow | undefined> {
  return withTenant(db, tenant, (trx) =>
    trx.selectFrom('aggregate').selectAll().where('request_id', '=', requestId).executeTakeFirst(),
  );
}
