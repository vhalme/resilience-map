import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator.ts';
import { buildHttp } from '../src/http.ts';
import { memoryStore } from './support/memory-store.ts';
import { silent } from './support/postgres.ts';
import { tv, vectorConfig } from './support/vectors.ts';

// PROTOCOL.md 7: owners' interface. 200 with a receipt, 422 with the protocol's code, 400
// for what is not a submission at all.

describe('aggregator A over HTTP', () => {
  let clock = new Date(tv.submissions[0]!.received_at);
  const aggregator = new Aggregator({
    config: vectorConfig(),
    store: memoryStore(),
    now: () => clock,
    log: silent,
  });
  let healthy = true;
  const app = buildHttp({
    aggregator,
    health: () => (healthy ? Promise.resolve() : Promise.reject(new Error('down'))),
  });
  const post = (body: unknown) =>
    app.inject({ method: 'POST', url: '/v1/submissions', payload: body as object });

  beforeAll(async () => {
    await aggregator.consider(tv.request, tv.invitation);
  });
  afterAll(() => app.close());

  it('answers a valid submission with a receipt', async () => {
    const s = tv.submissions[0]!;
    const res = await post(s.A);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ type: 'receipt', submission_id: s.A.submission_id });
  });

  it('answers a rejected one with its code, and nothing else', async () => {
    const n = tv.negative.find((x) => x.expected === 'not_invited')!;
    clock = new Date(n.received_at);
    const res = await post(n.submission);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ code: 'not_invited' });
  });

  it('refuses what is not a submission, including one with fields nobody signed', async () => {
    expect((await post({ hello: 'world' })).statusCode).toBe(400);
    const extra = await post({ ...tv.submissions[1]!.A, note: 'unsigned' });
    expect(extra.statusCode).toBe(400);
    expect(extra.json()).toEqual({ code: 'malformed' });
  });

  it('refuses an oversized body', async () => {
    const res = await post({ ...tv.submissions[1]!.A, ct: 'A'.repeat(64 * 1024) });
    expect(res.statusCode).toBe(413);
  });

  it('reports health, and its database being down', async () => {
    expect((await app.inject('/v1/health')).json()).toEqual({ status: 'ok', party: 'A' });
    healthy = false;
    expect((await app.inject('/v1/health')).statusCode).toBe(503);
  });
});
