import { metrics } from '@opentelemetry/api';

/**
 * An aggregator's metrics (SPEC C5, ADR 0019). No-ops without a meter provider (tests, plain
 * local runs). Attributes are the party and protocol codes only, never a request id, owner
 * id or value: few series, and nothing about who answered. Prometheus names: dots become
 * `_`, counters end in `_total`, seconds in `_seconds`.
 */
const meter = metrics.getMeter('resmap-aggregator');

/** Heartbeat, as the API's: the alert AggregatorDown fires when it stops arriving. */
meter
  .createObservableGauge('resmap.up', { description: '1 while the process runs' })
  .addCallback((r) => r.observe(1));

/** Submissions by outcome: `accepted` or the PROTOCOL.md 5.4 code */
export const submissions = meter.createCounter('resmap.aggregator.submissions', {
  description: 'Submissions received, by outcome',
});

/** Requests by outcome: `taken` or the PROTOCOL.md 5.2 code */
export const requests = meter.createCounter('resmap.aggregator.requests', {
  description: 'Requests considered, by outcome',
});

/** Results: `computed`, `posted`, or `refused` by the API */
export const results = meter.createCounter('resmap.aggregator.results', {
  description: 'Results computed, posted to the API, or refused by it',
});

/** Enrolments at B: `certified` or `refused` */
export const enrolments = meter.createCounter('resmap.aggregator.enrolments', {
  description: 'Enrolment attempts at B, by outcome',
});

let lastPoll: number | undefined;
/** Called after each polling round that reached the API */
export function polled(at: Date): void {
  lastPoll = at.getTime() / 1000;
}
meter
  .createObservableGauge('resmap.aggregator.poll.last_success', {
    description: 'Unix time of the last polling round that reached the API',
    unit: 's',
  })
  .addCallback((r) => {
    if (lastPoll !== undefined) r.observe(lastPoll);
  });
