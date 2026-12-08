import type { Aggregator, Logger } from './aggregator.ts';
import type { ApiClient } from './api-client.ts';
import { InvitationSchema, RequestSchema } from './messages.ts';
import { polled } from './telemetry/metrics.ts';

export interface PollSummary {
  taken: number;
  refused: number;
  closed: number;
  posted: number;
}

/**
 * One round (PROTOCOL.md 5.2, 5.4, 7): take new requests, close the ones past their
 * deadline, post every computed result the API has not acknowledged. A result stays stored
 * until the API accepts it (202) or says it already has it (409), so a lost answer or an
 * API that is down only delays it.
 */
export async function pollOnce(p: {
  api: ApiClient;
  aggregator: Aggregator;
  log: Logger;
}): Promise<PollSummary> {
  const { api, aggregator, log } = p;
  const summary: PollSummary = { taken: 0, refused: 0, closed: 0, posted: 0 };

  const items = await api.openRequests();
  polled(new Date());
  for (const item of items) {
    const request = RequestSchema.safeParse(item.request);
    const invitation = InvitationSchema.safeParse(item.invitation);
    if (!request.success || !invitation.success) {
      log.warn({}, 'malformed request or invitation from the API; skipped');
      summary.refused++;
      continue;
    }
    const outcome = await aggregator.consider(request.data, invitation.data);
    if (outcome === 'taken') summary.taken++;
    else if (outcome !== 'known') summary.refused++;
  }

  summary.closed = (await aggregator.closeDue()).length;

  for (const result of await aggregator.unpostedResults()) {
    const out = await api.postResult(result);
    if (out.kind === 'refused') {
      aggregator.resultRefused();
      // e.g. the API's clock is not yet past the deadline; tried again next round
      log.warn(
        { request_id: result.request_id, status: out.status, error: out.error },
        'result not accepted; will retry',
      );
      continue;
    }
    await aggregator.markPosted(result.request_id);
    summary.posted++;
    log.info({ request_id: result.request_id, outcome: out.kind }, 'result posted');
  }
  return summary;
}

/** Polls every `intervalMs` until stopped; a failed round is logged and the next one runs. */
export function startPolling(
  p: Parameters<typeof pollOnce>[0] & { intervalMs: number },
): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const round = async () => {
    try {
      await pollOnce(p);
    } catch (err) {
      p.log.error({ err: String(err) }, 'poll failed');
    }
    if (!stopped) timer = setTimeout(() => void round(), p.intervalMs);
  };
  void round();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
