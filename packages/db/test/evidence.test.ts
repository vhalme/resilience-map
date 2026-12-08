import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_OBSERVATION,
  appendObservation,
  createDb,
  latestObservation,
  latestTradeObservations,
  neighbourhood,
  parseTradeEdge,
  seedFixtures,
  type Database,
} from '../src/index.ts';

// Integration tests against a real Postgres. CI always sets these; locally, start
// `docker compose up -d postgres migrate` and export them (see README).
const ownerUrl = process.env.DATABASE_URL_OWNER;
const appUrl = process.env.DATABASE_URL;
const enabled = Boolean(ownerUrl && appUrl);
if (!enabled && process.env.CI) {
  // In CI a skipped database test would be a silent hole in the checks.
  throw new Error('CI must run the db tests: set DATABASE_URL_OWNER and DATABASE_URL');
}
if (!enabled) console.warn('db tests skipped: DATABASE_URL_OWNER / DATABASE_URL not set');

describe.skipIf(!enabled)('evidence layer (Postgres)', () => {
  let owner: Kysely<Database>;
  let app: Kysely<Database>;

  beforeAll(async () => {
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
    await seedFixtures(app);
  });

  afterAll(async () => {
    await owner.destroy();
    await app.destroy();
  });

  const subjectId = () => `test:${crypto.randomUUID()}`;

  it('appends an observation and its outbox event together', async () => {
    const id = await appendObservation(app, { ...FIXTURE_OBSERVATION, subjectId: subjectId() });
    const events = await owner
      .selectFrom('outbox')
      .selectAll()
      .where(sql<boolean>`payload->>'observationId' = ${id}`)
      .execute();
    expect(events).toHaveLength(1);
    expect(events[0]?.topic).toBe('observation.appended');
  });

  it('writes no observation when its outbox event fails (SPEC C9: together or not at all)', async () => {
    const sid = subjectId();
    const done = new Error('rolled back on purpose');
    // DDL is transactional: the constraint exists only inside this transaction, which is
    // always rolled back, so nothing outside the test sees it. What this proves: the
    // outbox failure escapes append_observation() (it is not caught inside the function),
    // so the one statement fails as a whole and its observation goes with it. A function
    // that swallowed the error would return an id and commit a row with no event.
    await expect(
      owner.transaction().execute(async (trx) => {
        await sql`
          ALTER TABLE outbox ADD CONSTRAINT test_reject_event
            CHECK (position(${sql.lit(sid)} in key) = 0) NOT VALID
        `.execute(trx);
        await sql`SAVEPOINT append`.execute(trx);
        await expect(
          appendObservation(trx, { ...FIXTURE_OBSERVATION, subjectId: sid }),
        ).rejects.toThrow(/test_reject_event/);
        await sql`ROLLBACK TO SAVEPOINT append`.execute(trx);
        const rows = await trx
          .selectFrom('observation')
          .select('id')
          .where('subject_id', '=', sid)
          .execute();
        expect(rows).toEqual([]);
        throw done;
      }),
    ).rejects.toBe(done);
  });

  it('writes neither row nor event when the observation is invalid', async () => {
    const sid = subjectId();
    await expect(
      appendObservation(app, { ...FIXTURE_OBSERVATION, subjectId: sid, p10: 99 }),
    ).rejects.toThrow();
    const rows = await owner
      .selectFrom('observation')
      .select('id')
      .where('subject_id', '=', sid)
      .execute();
    const events = await owner
      .selectFrom('outbox')
      .select('id')
      .where('key', '=', `edge:${sid}`)
      .execute();
    expect(rows).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it('stores the same evidence once, with one event', async () => {
    const o = { ...FIXTURE_OBSERVATION, subjectId: subjectId() };
    const first = await appendObservation(app, o);
    const again = await appendObservation(app, o);
    expect(again).toBe(first);
    const events = await owner
      .selectFrom('outbox')
      .select('id')
      .where('key', '=', `edge:${o.subjectId}`)
      .execute();
    expect(events).toHaveLength(1);
  });

  it('stores a revision with a later received date as a new vintage', async () => {
    const o = { ...FIXTURE_OBSERVATION, subjectId: subjectId() };
    const first = await appendObservation(app, o);
    const revised = await appendObservation(app, { ...o, receivedAt: '2027-02-01T00:00:00Z' });
    expect(revised).not.toBe(first);
  });

  it('refuses direct inserts, updates and deletes by the application role', async () => {
    const denied = { code: '42501' }; // insufficient_privilege
    await expect(
      sql`INSERT INTO observation (subject_kind) VALUES ('edge')`.execute(app),
    ).rejects.toMatchObject(denied);
    await expect(sql`UPDATE observation SET p50 = p50`.execute(app)).rejects.toMatchObject(denied);
    await expect(sql`DELETE FROM observation`.execute(app)).rejects.toMatchObject(denied);
  });

  it('answers as of a past date with only what was received by then', async () => {
    const sid = subjectId();
    const base = { ...FIXTURE_OBSERVATION, subjectId: sid };
    await appendObservation(app, {
      ...base,
      p10: 14,
      p50: 14,
      p90: 14,
      receivedAt: '2026-12-10T00:00:00Z',
    });
    await appendObservation(app, {
      ...base,
      p10: 16,
      p50: 16,
      p90: 16,
      receivedAt: '2027-03-10T00:00:00Z',
    });

    const inJanuary = await latestObservation(app, 'edge', sid, 'volume', new Date('2027-01-01'));
    const inApril = await latestObservation(app, 'edge', sid, 'volume', new Date('2027-04-01'));
    expect(inJanuary?.p50).toBe(14);
    expect(inApril?.p50).toBe(16);
  });

  it('returns the latest vintage per trade edge and month, as of a date', async () => {
    const material = `t${crypto.randomUUID().slice(0, 8)}`;
    const edge = `market:CN:${material}->market:DE:${material}`;
    const base = {
      ...FIXTURE_OBSERVATION,
      subjectId: edge,
      materialId: material,
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
    };
    await appendObservation(app, {
      ...base,
      p10: 14,
      p50: 14,
      p90: 14,
      receivedAt: '2026-11-13T09:00:00Z',
    });
    await appendObservation(app, {
      ...base,
      p10: 16,
      p50: 16,
      p90: 16,
      receivedAt: '2026-12-11T09:00:00Z',
    });
    const query = {
      material,
      field: 'volume' as const,
      fromMonth: '2026-09-01',
      toMonth: '2026-09-01',
    };

    const after = await latestTradeObservations(app, { ...query, asOf: new Date('2027-01-01') });
    const before = await latestTradeObservations(app, { ...query, asOf: new Date('2026-12-01') });
    expect(after.map((o) => o.p50)).toEqual([16]);
    expect(before.map((o) => o.p50)).toEqual([14]);
    expect(parseTradeEdge(after[0]!.subject_id)).toEqual({ origin: 'CN', destination: 'DE' });
  });

  it('finds a neighbourhood within n steps in both directions, and survives a cycle', async () => {
    const t = crypto.randomUUID().slice(0, 8);
    const m = `mat${t}`;
    await app
      .insertInto('material')
      .values({ id: m, name: m, kind: 'commodity', unit: 'kg' })
      .execute();
    const node = (id: string) => ({
      id: `${t}:${id}`,
      kind: 'market' as const,
      country: 'XT',
      material_id: m,
      company_id: null,
      sector_id: null,
      name: id,
      synthetic: true,
    });
    await app.insertInto('node').values(['a', 'b', 'c', 'd'].map(node)).execute();
    const edge = (from: string, to: string) => ({
      id: `${t}:${from}->${to}`,
      from_node: `${t}:${from}`,
      to_node: `${t}:${to}`,
      material_id: m,
      kind: 'trade' as const,
      synthetic: true,
    });
    // a -> b -> c -> a is a cycle; c -> d hangs off it
    await app
      .insertInto('edge')
      .values([edge('a', 'b'), edge('b', 'c'), edge('c', 'a'), edge('c', 'd')])
      .execute();

    const one = await neighbourhood(app, `${t}:a`, 1);
    expect(one.nodes.map((n) => n.name).sort()).toEqual(['a', 'b', 'c']); // b downstream, c upstream
    const two = await neighbourhood(app, `${t}:a`, 2);
    expect(two.nodes.map((n) => n.name).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(two.edges).toHaveLength(4);
  });

  it('keeps periods as calendar dates', async () => {
    const o = await latestObservation(app, 'edge', FIXTURE_OBSERVATION.subjectId, 'volume');
    expect(o?.period_start).toBe('2026-11-01');
  });
});
