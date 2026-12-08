import type { Result } from '@resmap/crypto';
import { describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator.ts';
import type { ApiClient, OpenItem, PostOutcome } from '../src/api-client.ts';
import { pollOnce } from '../src/poller.ts';
import { memoryStore } from './support/memory-store.ts';
import { silent } from './support/postgres.ts';
import { CLOSE_AT, tv, vectorConfig } from './support/vectors.ts';

// One polling round (PROTOCOL.md 5.2, 7): take what checks out, close what is due, and keep
// a result until the API has it.

function fakeApi(items: OpenItem[], answers: PostOutcome[]) {
  const posted: Result[] = [];
  const api: ApiClient = {
    openRequests: () => Promise.resolve(items),
    postResult: (r) => {
      posted.push(r);
      return Promise.resolve(answers.shift() ?? { kind: 'accepted' });
    },
  };
  return { api, posted };
}

const item = (request: unknown, invitation: unknown): OpenItem => ({
  request,
  invitation,
  received: [],
});

describe('polling the API', () => {
  it('takes the genuine request, refuses the others, and posts the result once due', async () => {
    let clock = new Date(tv.request.issued_at);
    const aggregator = new Aggregator({
      config: vectorConfig(),
      store: memoryStore(),
      now: () => clock,
      log: silent,
    });
    const bad = tv.request_cases.filter((c) => c.expected.aggregator !== 'ok');
    const { api, posted } = fakeApi(
      [
        item({ not: 'a request' }, {}),
        ...bad.map((c) => item(c.request, c.invitation)),
        item(tv.request, tv.invitation),
      ],
      [
        { kind: 'refused', status: 422, error: 'the deadline has not passed' },
        { kind: 'duplicate' },
      ],
    );

    expect(await pollOnce({ api, aggregator, log: silent })).toEqual({
      taken: 1,
      refused: bad.length + 1,
      closed: 0,
      posted: 0,
    });
    for (const s of tv.submissions) {
      clock = new Date(s.received_at);
      await aggregator.submit(s.A);
    }

    // Due, but the API refuses it for now: the result stays stored
    clock = CLOSE_AT;
    expect(await pollOnce({ api, aggregator, log: silent })).toMatchObject({
      closed: 1,
      posted: 0,
    });
    // Next round the API already has it (an earlier answer was lost): done
    expect(await pollOnce({ api, aggregator, log: silent })).toMatchObject({
      closed: 0,
      posted: 1,
    });
    expect(await pollOnce({ api, aggregator, log: silent })).toMatchObject({ posted: 0 });
    expect(posted).toEqual([tv.expected.results.A, tv.expected.results.A]);
  });
});
