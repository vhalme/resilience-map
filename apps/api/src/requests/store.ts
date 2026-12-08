import type { Combination, DataRequestRow, OpenRequest, RecordOutcome } from '@resmap/db';

/** What the request and aggregation routes need from storage; the real one wraps @resmap/db. */
export interface RequestStore {
  targetGroupOwners(group: string): Promise<string[]>;
  insert(r: {
    id: string;
    tenant: string;
    createdBy: string;
    request: unknown;
    invitation: unknown;
    audit: Record<string, unknown>;
  }): Promise<void>;
  get(id: string, tenant: string): Promise<DataRequestRow | undefined>;
  list(tenant: string): Promise<DataRequestRow[]>;
  /** Requests inviting an organisation, across tenants: the request only (owners) */
  forOwner(organisation: string): Promise<{ id: string; request: unknown }[]>;
  /** Requests not yet combined, across tenants (aggregators only) */
  openForAggregation(): Promise<OpenRequest[]>;
  recordResult(
    r: { requestId: string; party: 'A' | 'B'; result: unknown; userId: string; count: string },
    rules: {
      admit: (request: unknown) => string | null;
      decide: (results: Record<'A' | 'B', unknown>, request: unknown) => Combination;
    },
  ): Promise<RecordOutcome>;
}
