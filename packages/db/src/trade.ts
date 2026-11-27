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
