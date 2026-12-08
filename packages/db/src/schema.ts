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
  /** The owner's consent the figure crossed under (ADR 0021) */
  consent_ref: string | null;
  /** The source's own id for the item (a platform reading id) */
  external_id: string | null;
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

export interface MaterialTable {
  id: string;
  name: string;
  kind: 'commodity' | 'engineered';
  unit: string;
}

export interface MaterialLinkTable {
  from_material: string;
  to_material: string;
  kind: 'input_to' | 'substitute_for';
  coefficient: number | null;
  source_id: string;
}

export interface SectorTable {
  id: string;
  name: string;
  priority: boolean;
}

export interface CompanyTable {
  id: string;
  name: string;
  country: string;
  identifiers: unknown;
  synthetic: boolean;
}

export interface NodeTable {
  id: string;
  kind: 'market' | 'site';
  country: string;
  material_id: string | null;
  company_id: string | null;
  sector_id: string | null;
  name: string;
  synthetic: boolean;
}

export interface SiteMaterialTable {
  site_id: string;
  material_id: string;
  role: 'consumes' | 'produces';
}

export interface EdgeTable {
  id: string;
  from_node: string;
  to_node: string;
  material_id: string;
  kind: 'trade' | 'draw' | 'output' | 'direct';
  synthetic: boolean;
}

export interface ScenarioRunTable {
  id: ColumnType<string, string, never>;
  tenant: ColumnType<string, string, never>;
  created_at: Generated<Date>;
  created_by: string | null;
  as_of: ColumnType<Date, string, never>;
  engine_version: string;
  assumptions: ColumnType<unknown, string, never>;
  result: ColumnType<unknown, string, never>;
}

export interface AuthLoginTable {
  id_hash: string;
  state: string;
  nonce: string;
  code_verifier: string;
  return_to: string;
  expires_at: Date;
}

export interface AuthSessionTable {
  id_hash: string;
  user_id: string;
  tenant: string | null;
  principal: ColumnType<unknown, string, string>;
  access_token: string;
  refresh_token: string | null;
  id_token: string | null;
  access_expires_at: Date;
  expires_at: Date;
  created_at: Generated<Date>;
}

export interface AuditLogTable {
  tenant: string;
  seq: string;
  at: Date;
  user_id: string;
  action: string;
  params: unknown;
  prev_hash: string;
  hash: string;
}

export interface DataRequestTable {
  id: string;
  tenant: string;
  created_by: string;
  created_at: Generated<Date>;
  request: ColumnType<unknown, string, never>;
  invitation: ColumnType<unknown, string, never>;
}

export interface AggregationResultTable {
  request_id: string;
  party: 'A' | 'B';
  tenant: string;
  received_at: Generated<Date>;
  result: ColumnType<unknown, string, never>;
}

export type AggregateStatus = 'ok' | 'suppressed' | 'inconsistent' | 'rejected' | 'invalid';

export interface AggregateTable {
  request_id: string;
  tenant: string;
  status: AggregateStatus;
  value: string | null;
  count: string | null;
  reason: string | null;
  combined_at: Generated<Date>;
}

/** SPEC C6: a news item read for alerts (migration 0012) */
export interface NewsItemTable {
  id: string;
  source_id: string;
  title: string;
  url: string | null;
  published: string;
  text: string;
  synthetic: boolean;
  received_at: Date;
}

/** SPEC C6: a supply event that passed the code checks; append-only */
export interface AlertTable {
  id: Generated<string>;
  item_id: string;
  type:
    | 'export_restriction'
    | 'export_restriction_lifted'
    | 'production_outage'
    | 'capacity_change'
    | 'other';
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
  observation_id: string | null;
}

export interface Database {
  source: SourceTable;
  observation: ObservationTable;
  outbox: OutboxTable;
  material: MaterialTable;
  material_link: MaterialLinkTable;
  sector: SectorTable;
  company: CompanyTable;
  node: NodeTable;
  site_material: SiteMaterialTable;
  edge: EdgeTable;
  scenario_run: ScenarioRunTable;
  auth_login: AuthLoginTable;
  auth_session: AuthSessionTable;
  audit_log: AuditLogTable;
  data_request: DataRequestTable;
  aggregation_result: AggregationResultTable;
  aggregate: AggregateTable;
  news_item: NewsItemTable;
  alert: AlertTable;
}
