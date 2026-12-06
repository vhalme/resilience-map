import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDb,
  getDataRequest,
  insertDataRequest,
  openAggregationRequests,
  readChain,
  recordAggregationResult,
  type Combination,
  type Database,
} from '../src/index.ts';

// SPEC C4 / PROTOCOL.md 6-7 storage: aggregators see open requests across tenants through
// one narrow function; results land under the request's tenant with RLS on, are audited,
// and are combined exactly once, even when A and B report at the same moment.
const ownerUrl = process.env.DATABASE_URL_OWNER;
const appUrl = process.env.DATABASE_URL;
const enabled = Boolean(ownerUrl && appUrl);
if (!enabled && process.env.CI) throw new Error('CI must run the db tests');

describe.skipIf(!enabled)('aggregation (Postgres)', () => {
  let owner: Kysely<Database>;
  let app: Kysely<Database>;
  const tag = randomUUID().slice(0, 8);
  const T1 = `agg-a-${tag}`;
  const T2 = `agg-b-${tag}`;
  const ok: Combination = { status: 'ok', value: '12.5', count: '5', reason: null };
  const rules = (decided: { calls: number }) => ({
    admit: () => null,
    decide: () => {
      decided.calls++;
      return ok;
    },
  });
  const newRequest = async (tenant: string) => {
    const id = randomUUID();
    await insertDataRequest(app, {
      id,
      tenant,
      createdBy: 'user',
      request: { request_id: id, tenant },
      invitation: { request_id: id, owner_ids: ['company:x'] },
      audit: { requestId: id },
    });
    return id;
  };
  const result = (id: string, party: 'A' | 'B') => ({
    requestId: id,
    party,
    result: { request_id: id, party, sum: '7' },
    userId: `service-account-aggregator-${party.toLowerCase()}`,
    count: '5',
  });

  beforeAll(() => {
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
  });

  afterAll(async () => {
    for (const table of ['aggregate', 'aggregation_result', 'data_request', 'audit_log'])
      await sql`DELETE FROM ${sql.table(table)} WHERE tenant IN (${T1}, ${T2})`.execute(owner);
    await Promise.all([owner.destroy(), app.destroy()]);
  });

  it('aggregators see open requests of every tenant, with who has reported', async () => {
    const r1 = await newRequest(T1);
    const r2 = await newRequest(T2);
    await recordAggregationResult(app, result(r1, 'A'), rules({ calls: 0 }));
    const open = await openAggregationRequests(app);
    expect(open.find((o) => o.id === r1)).toMatchObject({ received: ['A'] });
    expect(open.find((o) => o.id === r2)).toMatchObject({ received: [] });
  });

  it('without that function, the app role still sees no tenant’s rows', async () => {
    const rows = await sql`SELECT * FROM aggregation_result`.execute(app);
    expect(rows.rows).toEqual([]);
  });

  it('waits for the other party, then combines once and audits both steps', async () => {
    const id = await newRequest(T1);
    const decided = { calls: 0 };
    expect(await recordAggregationResult(app, result(id, 'B'), rules(decided))).toEqual({
      kind: 'waiting',
    });
    const done = await recordAggregationResult(app, result(id, 'A'), rules(decided));
    expect(done).toMatchObject({ kind: 'combined', aggregate: { status: 'ok', value: '12.5' } });
    expect(decided.calls).toBe(1);
    expect((await getDataRequest(app, id, T1))?.aggregate).toMatchObject({ count: '5' });
    expect(await getDataRequest(app, id, T2)).toBeUndefined();
    expect((await openAggregationRequests(app)).some((o) => o.id === id)).toBe(false);

    const actions = (await readChain(owner, T1))
      .map((r) => JSON.parse(r.canonical) as { action: string; params: { requestId?: string } })
      .filter((r) => r.params.requestId === id)
      .map((r) => r.action);
    expect(actions).toEqual([
      'request.create',
      'aggregation.result',
      'aggregation.result',
      'aggregation.combine',
    ]);
  });

  it('takes one result per party, and none after the combination', async () => {
    const id = await newRequest(T1);
    await recordAggregationResult(app, result(id, 'A'), rules({ calls: 0 }));
    expect(await recordAggregationResult(app, result(id, 'A'), rules({ calls: 0 }))).toEqual({
      kind: 'duplicate',
    });
    await recordAggregationResult(app, result(id, 'B'), rules({ calls: 0 }));
    expect(await recordAggregationResult(app, result(id, 'B'), rules({ calls: 0 }))).toEqual({
      kind: 'duplicate',
    });
  });

  it('combines exactly once when A and B report at the same moment', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await newRequest(T1);
      const decided = { calls: 0 };
      const outcomes = await Promise.all([
        recordAggregationResult(app, result(id, 'A'), rules(decided)),
        recordAggregationResult(app, result(id, 'B'), rules(decided)),
      ]);
      expect(outcomes.map((o) => o.kind).sort()).toEqual(['combined', 'waiting']);
      expect(decided.calls).toBe(1);
    }
  });

  it('a refused result stores nothing', async () => {
    const id = await newRequest(T1);
    const outcome = await recordAggregationResult(app, result(id, 'A'), {
      admit: () => 'too early',
      decide: () => ok,
    });
    expect(outcome).toEqual({ kind: 'refused', reason: 'too early' });
    expect((await openAggregationRequests(app)).find((o) => o.id === id)?.received).toEqual([]);
  });

  it('an unknown request is reported, not created', async () => {
    const outcome = await recordAggregationResult(
      app,
      result(randomUUID(), 'A'),
      rules({ calls: 0 }),
    );
    expect(outcome).toEqual({ kind: 'unknown_request' });
  });

  it('results and aggregates are append-only for the app role', async () => {
    await expect(sql`UPDATE aggregate SET value = '0'`.execute(app)).rejects.toThrow(
      /permission denied/,
    );
    await expect(sql`DELETE FROM aggregation_result`.execute(app)).rejects.toThrow(
      /permission denied/,
    );
  });
});
