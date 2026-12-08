import { metrics, type Attributes } from '@opentelemetry/api';

/**
 * The API's own metrics (SPEC C5, ADR 0019). Without a meter provider (tests, plain local
 * runs) these are no-ops. Names become Prometheus names with `_` and a unit suffix, e.g.
 * resmap.http.request.duration (s) -> resmap_http_request_duration_seconds.
 */
const meter = metrics.getMeter('resmap-api');

export const requestDuration = meter.createHistogram('resmap.http.request.duration', {
  description: 'API request duration by route, method and status',
  unit: 's',
  // The SDK's default buckets (0, 5, 10, 25 ...) suit milliseconds; in seconds every request
  // would land in the first bucket and every percentile would read about 4.75 s.
  advice: { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] },
});

export const scenarioRuns = meter.createCounter('resmap.scenario.runs', {
  description: 'Scenario runs stored, by tenant',
});

export const logins = meter.createCounter('resmap.auth.logins', {
  description: 'Completed and failed web logins',
});

/**
 * Combinations of A's and B's results, by status (PROTOCOL.md 6). `inconsistent` means A and
 * B counted different contributors; `rejected` and `invalid` mean a result did not add up or
 * verify. All three raise the alert AggregationNotCombined. No request id: one series each.
 */
export const aggregations = meter.createCounter('resmap.aggregation.combined', {
  description: 'Aggregator result pairs combined, by status',
});

/**
 * Heartbeat: metrics are pushed, so Prometheus has no target to mark down. The alert
 * "API down" fires when this series stops arriving (ADR 0019, 3).
 */
meter
  .createObservableGauge('resmap.up', { description: '1 while the API process runs' })
  .addCallback((r) => r.observe(1));

let lastAnchor: number | undefined;
/** Called after each successful anchor (ADR 0018) */
export function anchored(at: Date): void {
  lastAnchor = at.getTime() / 1000;
}
meter
  .createObservableGauge('resmap.audit.anchor.last_success', {
    description: 'Unix time of the last audit anchor written to the log stream',
    unit: 's',
  })
  .addCallback((r) => {
    if (lastAnchor !== undefined) r.observe(lastAnchor);
  });

/**
 * Newest reading received through the corporate platform (ADR 0021): the platform is
 * another organisation's system, so we watch what arrives from it, not its servers. The
 * alert PlatformReadingsStale fires when the weekly feed stops.
 */
export function observePlatformFreshness(latest: () => Promise<Date | null>): void {
  meter
    .createObservableGauge('resmap.platform.latest_received', {
      description: 'Unix time of the newest inventory reading received via the platform',
      unit: 's',
    })
    .addCallback(async (r) => {
      const at = await latest().catch(() => null);
      if (at) r.observe(at.getTime() / 1000);
    });
}

/**
 * Newest received date per source: the data's own clock. An alert fires when a monthly
 * source has not delivered for too long (ingest staleness).
 */
export function observeDataFreshness(
  latest: () => Promise<{ source: string; receivedAt: Date }[]>,
): void {
  meter
    .createObservableGauge('resmap.data.latest_received', {
      description: 'Unix time of the newest observation received, per source',
      unit: 's',
    })
    .addCallback(async (r) => {
      for (const x of await latest().catch(() => []))
        r.observe(x.receivedAt.getTime() / 1000, { source: x.source } satisfies Attributes);
    });
}
