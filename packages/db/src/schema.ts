import type { ColumnType, Generated } from 'kysely';

/** Table types for Kysely. Mirrors the migrations; SPEC §4.5. */

export interface SourceTable {
  id: string;
  name: string;
  kind: 'statistics' | 'company' | 'news' | 'analyst' | 'generator';
  url: string | null;
  licence: string | null;
  attribution: string | null;
}

export interface ObservationTable {
  id: Generated<string>;
  subject_kind: 'edge' | 'node' | 'node_group';
  subject_id: string;
  field: string;
  material_id: string | null;
  p10: number;
  p50: number;
  p90: number;
  unit: string;
  /** ISO date strings (the date parser is overridden in client.ts) */
  period_start: string;
  period_end: string;
  period_from_source: boolean;
  received_at: ColumnType<Date, string, never>;
  source_id: string;
  trust: number;
  basis: 'reported' | 'derived' | 'inferred';
  synthetic: boolean;
  request_id: string | null;
  created_at: Generated<Date>;
}

export interface OutboxTable {
  id: Generated<string>;
  topic: string;
  key: string;
  payload: unknown;
  created_at: Generated<Date>;
  processed_at: Date | null;
}

export interface Database {
  source: SourceTable;
  observation: ObservationTable;
  outbox: OutboxTable;
}
