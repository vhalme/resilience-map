import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDb,
  getScenarioRun,
  insertScenarioRun,
  withTenant,
  type Database,
} from '../src/index.ts';

// ADR 0017: the database itself keeps tenants apart, even from a query that forgets to.
// Runs as the API's own login role (DATABASE_URL), which is subject to row-level security.
const ownerUrl = process.env.DATABASE_URL_OWNER;
const appUrl = process.env.DATABASE_URL;
const enabled = Boolean(ownerUrl && appUrl);
if (!enabled && process.env.CI) throw new Error('CI must run the db tests');

describe.skipIf(!enabled)('tenant isolation (Postgres row-level security)', () => {
  let owner: Kysely<Database>;
  let app: Kysely<Database>;
  /** One connection only, to see what a pooled connection remembers between requests */
  let single: Kysely<Database>;
  // Fresh tenant names per run, so leftovers from other runs never count
  const A = `test-a-${randomUUID().slice(0, 8)}`;
  const B = `test-b-${randomUUID().slice(0, 8)}`;
  const runA = randomUUID();

  const count = async (db: Kysely<Database>) =>
    Number(
      (await sql<{ n: string }>`SELECT count(*) AS n FROM scenario_run`.execute(db)).rows[0]!.n,
    );

  beforeAll(async () => {
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
    single = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: appUrl!, max: 1 }) }),
    });
    await insertScenarioRun(app, {
      id: runA,
      tenant: A,
      asOf: new Date(),
      engineVersion: 'test',
      assumptions: {},
      result: { id: runA },
      createdBy: 'user-a',
    });
  });

  afterAll(async () => {
    await owner.deleteFrom('scenario_run').where('tenant', 'in', [A, B]).execute();
    await owner.deleteFrom('audit_log').where('tenant', 'in', [A, B]).execute();
    await Promise.all([owner.destroy(), app.destroy(), single.destroy()]);
  });

  it('the owning tenant reads its run', async () => {
    expect((await getScenarioRun(app, runA, { tenant: A, userId: 'user-a' }))?.created_by).toBe(
      'user-a',
    );
  });

  it('another tenant does not', async () => {
    expect(await getScenarioRun(app, runA, { tenant: B, userId: 'user-b' })).toBeUndefined();
  });

  it('a query with no WHERE clause sees only the tenant set for it', async () => {
    const seen = await withTenant(app, B, (trx) =>
      trx.selectFrom('scenario_run').select('tenant').execute(),
    );
    expect(seen.every((r) => r.tenant === B)).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('with no tenant set, the app role sees no runs at all', async () => {
    expect(await count(owner)).toBeGreaterThan(0); // the run exists
    expect(await count(app)).toBe(0);
  });

  it('a pooled connection forgets the tenant when the transaction ends', async () => {
    await withTenant(single, A, async (trx) => expect(await count(trx)).toBeGreaterThan(0));
    expect(await count(single)).toBe(0); // same connection, no tenant any more
  });

  it('a tenant cannot write a run for another tenant', async () => {
    const write = withTenant(app, A, (trx) =>
      trx
        .insertInto('scenario_run')
        .values({
          id: randomUUID(),
          tenant: B,
          as_of: new Date().toISOString(),
          engine_version: 'test',
          assumptions: '{}',
          result: '{}',
          created_by: 'user-a',
        })
        .execute(),
    );
    await expect(write).rejects.toThrow(/row-level security/);
  });

  it('runs are append-only for the app role', async () => {
    const change = withTenant(app, A, (trx) =>
      trx
        .updateTable('scenario_run')
        .set({ created_by: 'someone' })
        .where('id', '=', runA)
        .execute(),
    );
    await expect(change).rejects.toThrow(/permission denied/);
    const remove = withTenant(app, A, (trx) =>
      trx.deleteFrom('scenario_run').where('id', '=', runA).execute(),
    );
    await expect(remove).rejects.toThrow(/permission denied/);
  });

  it('an empty tenant is refused before reaching the database', async () => {
    await expect(withTenant(app, '', () => Promise.resolve())).rejects.toThrow(/tenant/);
  });
});
