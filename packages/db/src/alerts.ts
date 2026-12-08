import type { Kysely } from 'kysely';
import type { Database } from './schema.ts';

/** An alert with its item and source, newest first (SPEC C6) */
export interface AlertRow {
  id: string;
  type: Database['alert']['type'];
  country: string;
  product: string;
  effective_from: string | null;
  stated_share: number | null;
  stated_capacity_t: number | null;
  quote: string;
  confidence: number;
  period_from_source: boolean;
  synthetic: boolean;
  model: string;
  prompt_version: string;
  extracted_at: Date;
  item_id: string;
  title: string;
  url: string | null;
  published: string;
  source_id: string;
  source_name: string;
  licence: string | null;
}

export async function listAlerts(db: Kysely<Database>, limit = 100): Promise<AlertRow[]> {
  return db
    .selectFrom('alert as a')
    .innerJoin('news_item as i', 'i.id', 'a.item_id')
    .innerJoin('source as s', 's.id', 'i.source_id')
    .select([
      'a.id',
      'a.type',
      'a.country',
      'a.product',
      'a.effective_from',
      'a.stated_share',
      'a.stated_capacity_t',
      'a.quote',
      'a.confidence',
      'a.period_from_source',
      'a.synthetic',
      'a.model',
      'a.prompt_version',
      'a.extracted_at',
      'i.id as item_id',
      'i.title',
      'i.url',
      'i.published',
      's.id as source_id',
      's.name as source_name',
      's.licence',
    ])
    .orderBy('i.published', 'desc')
    .orderBy('a.id')
    .limit(limit)
    .execute();
}
