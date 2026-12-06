import { sql, type Kysely, type Selectable } from 'kysely';
import type { Database, ObservationTable } from './schema.ts';

export type Observation = Selectable<ObservationTable>;

export interface NewObservation {
  subjectKind: ObservationTable['subject_kind'];
  subjectId: string;
  field: string;
  materialId?: string;
  p10: number;
  p50: number;
  p90: number;
  unit: string;
  periodStart: string;
  periodEnd: string;
  periodFromSource: boolean;
  receivedAt: string;
  sourceId: string;
  trust: number;
  basis: ObservationTable['basis'];
  synthetic: boolean;
  requestId?: string;
}

/** The only way to write an observation (ADR 0008): row and outbox event in one transaction. */
export async function appendObservation(db: Kysely<Database>, o: NewObservation): Promise<string> {
  const result = await sql<{ id: string }>`
    SELECT append_observation(
      ${o.subjectKind}, ${o.subjectId}, ${o.field}, ${o.materialId ?? null},
      ${o.p10}, ${o.p50}, ${o.p90}, ${o.unit},
      ${o.periodStart}::date, ${o.periodEnd}::date, ${o.periodFromSource},
      ${o.receivedAt}::timestamptz, ${o.sourceId}, ${o.trust}::real, ${o.basis},
      ${o.synthetic}, ${o.requestId ?? null}
    ) AS id
  `.execute(db);
  const row = result.rows[0];
  if (!row) throw new Error('append_observation returned no id');
  return String(row.id);
}

/**
 * The newest observation for a subject and field, as known at `asOf` (vintage): only
 * observations received up to then count.
 */
export async function latestObservation(
  db: Kysely<Database>,
  subjectKind: ObservationTable['subject_kind'],
  subjectId: string,
  field: string,
  asOf: Date = new Date(),
): Promise<Observation | undefined> {
  return db
    .selectFrom('observation')
    .selectAll()
    .where('subject_kind', '=', subjectKind)
    .where('subject_id', '=', subjectId)
    .where('field', '=', field)
    .where('received_at', '<=', asOf)
    .orderBy('received_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
}

/** Newest received date per source: how fresh each source's data is (monitoring). */
export async function latestReceivedPerSource(
  db: Kysely<Database>,
): Promise<{ source: string; receivedAt: Date }[]> {
  const rows = await db
    .selectFrom('observation')
    .select(['source_id', (eb) => eb.fn.max('received_at').as('latest')])
    .where('synthetic', '=', false)
    .groupBy('source_id')
    .execute();
  return rows.map((r) => ({ source: r.source_id, receivedAt: new Date(r.latest) }));
}
