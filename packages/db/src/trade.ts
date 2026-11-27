import { sql, type Kysely } from 'kysely';
import type { Observation } from './observations.ts';
import type { Database } from './schema.ts';

export interface TradeQuery {
  material: string;
  field: 'volume' | 'trade_value';
  /** inclusive, first days of months (YYYY-MM-01) */
  fromMonth: string;
  toMonth: string;
  asOf?: Date;
}

/**
 * Trade edges between markets for a range of months: for each edge and month, the newest
 * observation received up to `asOf` (the vintage known then).
 */
export async function latestTradeObservations(
  db: Kysely<Database>,
  q: TradeQuery,
): Promise<Observation[]> {
  const asOf = q.asOf ?? new Date();
  const pattern = `market:%:${q.material}->market:%:${q.material}`;
  const result = await sql<Observation>`
    SELECT DISTINCT ON (subject_id, period_start) *
    FROM observation
    WHERE subject_kind = 'edge'
      AND subject_id LIKE ${pattern}
      AND field = ${q.field}
      AND period_start BETWEEN ${q.fromMonth}::date AND ${q.toMonth}::date
      AND received_at <= ${asOf}
    ORDER BY subject_id, period_start, received_at DESC, id DESC
  `.execute(db);
  return result.rows;
}

const EDGE = /^market:([^:]+):([^:]+)->market:([^:]+):([^:]+)$/;

/** "market:CN:gallium->market:DE:gallium" -> { origin: 'CN', destination: 'DE' } */
export function parseTradeEdge(subjectId: string): { origin: string; destination: string } {
  const m = EDGE.exec(subjectId);
  if (!m) throw new Error(`not a trade edge id: ${subjectId}`);
  return { origin: m[1]!, destination: m[3]! };
}

/**
 * Months a source has loaded for a material, as known at `asOf`: written by loaders as
 * `coverage:<source>:<material>` observations. A covered month without trade rows means
 * nothing was traded; an uncovered month means we have no data for it.
 */
export async function coveredMonths(
  db: Kysely<Database>,
  q: { sourceId: string; material: string; fromMonth: string; toMonth: string; asOf?: Date },
): Promise<Set<string>> {
  const rows = await db
    .selectFrom('observation')
    .select('period_start')
    .distinct()
    .where('subject_kind', '=', 'node')
    .where('subject_id', '=', `coverage:${q.sourceId}:${q.material}`)
    .where('period_start', '>=', q.fromMonth)
    .where('period_start', '<=', q.toMonth)
    .where('received_at', '<=', q.asOf ?? new Date())
    .execute();
  return new Set(rows.map((r) => r.period_start.slice(0, 7)));
}
