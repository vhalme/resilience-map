import type {
  AlertRow,
  GraphEdge,
  GraphNode,
  Observation,
  ScenarioRun,
  TradeQuery,
} from '@resmap/db';
import type { ScenarioSource } from './scenario/service.ts';

/** What the routes need from storage; the real one wraps @resmap/db, tests use a fake. */
export interface ObservationReader extends ScenarioSource {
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
  /** News alerts, newest first (SPEC C6) */
  alerts(): Promise<AlertRow[]>;
  materialLinks(): Promise<{ from: string; to: string }[]>;
  /** Stores a run for the caller's tenant (ADR 0017) and audits it (ADR 0018) */
  insertScenarioRun(run: {
    id: string;
    tenant: string;
    createdBy: string;
    asOf: Date;
    engineVersion: string;
    assumptions: unknown;
    result: unknown;
  }): Promise<string>;
  /** The tenant's run, or nothing; another tenant's run looks like no run. Audited. */
  getScenarioRun(
    id: string,
    actor: { tenant: string; userId: string },
  ): Promise<ScenarioRun | undefined>;
}
