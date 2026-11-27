import type { GraphEdge, GraphNode, Observation, TradeQuery } from '@resmap/db';

/** What the routes need from storage; the real one wraps @resmap/db, tests use a fake. */
export interface ObservationReader {
  latest(
    subjectKind: Observation['subject_kind'],
    subjectId: string,
    field: string,
    asOf: Date,
  ): Promise<Observation | undefined>;
  sourceName(sourceId: string): Promise<string | undefined>;
  /** Latest vintage per trade edge and month, as of a date */
  tradeFlows(q: TradeQuery): Promise<Observation[]>;
  parseTradeEdge(subjectId: string): { origin: string; destination: string };
  /** Months (YYYY-MM) the trade source has loaded, as of a date */
  coveredMonths(q: {
    sourceId: string;
    material: string;
    fromMonth: string;
    toMonth: string;
    asOf?: Date;
  }): Promise<Set<string>>;
  neighbourhood(start: string, steps: number): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }>;
  latestForMonth(q: {
    subjectIds: string[];
    field: string;
    month: string;
    asOf?: Date;
  }): Promise<Observation[]>;
  observationsOf(q: { subjectId: string; field: string; asOf?: Date }): Promise<Observation[]>;
  startNodes(country: string): Promise<GraphNode[]>;
  materialLinks(): Promise<{ from: string; to: string }[]>;
}
