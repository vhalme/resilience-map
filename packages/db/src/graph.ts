import { sql, type Kysely, type Selectable } from 'kysely';
import type { Observation } from './observations.ts';
import type { Database, EdgeTable, NodeTable } from './schema.ts';

export type GraphNode = Selectable<NodeTable> & {
  company_name: string | null;
  sector_name: string | null;
};
export type GraphEdge = Selectable<EdgeTable>;

/**
 * Nodes within `steps` edges of `start`, in both directions (ADR 0004: a recursive query
 * selects the subgraph; the domain lays it out). Each path carries the nodes it visited, so
 * a cycle can't make it loop.
 */
export async function neighbourhood(
  db: Kysely<Database>,
  start: string,
  steps: number,
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const reached = await sql<{ id: string }>`
    WITH RECURSIVE walk(id, depth, path) AS (
      SELECT ${start}::text, 0, ARRAY[${start}::text]
      UNION ALL
      SELECT nxt.id, w.depth + 1, w.path || nxt.id
      FROM walk w
      JOIN edge e ON e.from_node = w.id OR e.to_node = w.id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN e.from_node = w.id THEN e.to_node ELSE e.from_node END AS id
      ) nxt
      WHERE w.depth < ${steps} AND NOT nxt.id = ANY(w.path)
    )
    SELECT DISTINCT id FROM walk
  `.execute(db);
  const ids = reached.rows.map((r) => r.id);
  if (ids.length === 0) return { nodes: [], edges: [] };

  const nodes = await db
    .selectFrom('node')
    .leftJoin('company', 'company.id', 'node.company_id')
    .leftJoin('sector', 'sector.id', 'node.sector_id')
    .selectAll('node')
    .select(['company.name as company_name', 'sector.name as sector_name'])
    .where('node.id', 'in', ids)
    .execute();
  const edges = await db
    .selectFrom('edge')
    .selectAll()
    .where('from_node', 'in', ids)
    .where('to_node', 'in', ids)
    .execute();
  return { nodes, edges };
}

/** Newest observation per subject for one field and month, as known at `asOf`. */
export async function latestForMonth(
  db: Kysely<Database>,
  q: { subjectIds: string[]; field: string; month: string; asOf?: Date },
): Promise<Observation[]> {
  if (q.subjectIds.length === 0) return [];
  const result = await sql<Observation>`
    SELECT DISTINCT ON (subject_id) *
    FROM observation
    WHERE subject_id = ANY(${q.subjectIds})
      AND field = ${q.field}
      AND period_start = ${q.month}::date
      AND received_at <= ${q.asOf ?? new Date()}
    ORDER BY subject_id, received_at DESC, id DESC
  `.execute(db);
  return result.rows;
}

/** Every observation of one subject and field, newest period and vintage first. */
export async function observationsOf(
  db: Kysely<Database>,
  q: { subjectId: string; field: string; limit?: number; asOf?: Date },
): Promise<Observation[]> {
  return db
    .selectFrom('observation')
    .selectAll()
    .where('subject_id', '=', q.subjectId)
    .where('field', '=', q.field)
    .where('received_at', '<=', q.asOf ?? new Date())
    .orderBy('period_start', 'desc')
    .orderBy('received_at', 'desc')
    .limit(q.limit ?? 24)
    .execute();
}

/** Start points for the supply-network screen: sites, and markets that have edges. */
export async function startNodes(db: Kysely<Database>, country: string): Promise<GraphNode[]> {
  return db
    .selectFrom('node')
    .leftJoin('company', 'company.id', 'node.company_id')
    .leftJoin('sector', 'sector.id', 'node.sector_id')
    .selectAll('node')
    .select(['company.name as company_name', 'sector.name as sector_name'])
    .where('node.country', '=', country)
    .orderBy('node.kind')
    .orderBy('node.name')
    .execute();
}

/** `input_to` links between materials, for ordering the steps of the network. */
export async function materialLinks(db: Kysely<Database>): Promise<{ from: string; to: string }[]> {
  return db
    .selectFrom('material_link')
    .select(['from_material as from', 'to_material as to'])
    .where('kind', '=', 'input_to')
    .execute();
}

export type CountryNode = GraphNode & { sector_priority: boolean | null };

/**
 * A country's network for a scenario: its markets and sites, and every edge that ends in
 * one of them (trade from abroad, draws, outputs). Exports out of the country are left out
 * (SPEC 7).
 */
export async function countryGraph(
  db: Kysely<Database>,
  country: string,
): Promise<{ nodes: CountryNode[]; edges: GraphEdge[]; foreign: GraphNode[] }> {
  const nodes = await db
    .selectFrom('node')
    .leftJoin('company', 'company.id', 'node.company_id')
    .leftJoin('sector', 'sector.id', 'node.sector_id')
    .selectAll('node')
    .select([
      'company.name as company_name',
      'sector.name as sector_name',
      'sector.priority as sector_priority',
    ])
    .where('node.country', '=', country)
    .execute();
  const ids = nodes.map((n) => n.id);
  if (ids.length === 0) return { nodes: [], edges: [], foreign: [] };
  const edges = await db.selectFrom('edge').selectAll().where('to_node', 'in', ids).execute();
  const foreignIds = [...new Set(edges.map((e) => e.from_node))].filter((id) => !ids.includes(id));
  const foreign =
    foreignIds.length === 0
      ? []
      : await db
          .selectFrom('node')
          .leftJoin('company', 'company.id', 'node.company_id')
          .leftJoin('sector', 'sector.id', 'node.sector_id')
          .selectAll('node')
          .select(['company.name as company_name', 'sector.name as sector_name'])
          .where('node.id', 'in', foreignIds)
          .execute();
  return { nodes, edges, foreign };
}
