import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendAudit,
  auditHeads,
  createDb,
  insertScenarioRun,
  readChain,
  verifyChain,
  withTenant,
  type Anchor,
  type Database,
} from '../src/index.ts';

// SPEC C5 acceptance / ADR 0018: the verifier detects a modified row, deleted newest rows
// and a rewritten chain (against an anchor). Tampering is done as the database owner,
// which is exactly the person a hash chain has to catch.
const ownerUrl = process.env.DATABASE_URL_OWNER;
const appUrl = process.env.DATABASE_URL;
const enabled = Boolean(ownerUrl && appUrl);
if (!enabled && process.env.CI) throw new Error('CI must run the db tests');

describe.skipIf(!enabled)('audit hash chain (Postgres)', () => {
  let owner: Kysely<Database>;
  let app: Kysely<Database>;
  const tenants: string[] = [];

  beforeAll(() => {
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
  });

  afterAll(async () => {
    if (tenants.length) {
      await owner.deleteFrom('audit_log').where('tenant', 'in', tenants).execute();
      await owner.deleteFrom('scenario_run').where('tenant', 'in', tenants).execute();
    }
    await Promise.all([owner.destroy(), app.destroy()]);
  });

  /** A fresh tenant whose chain has `n` rows, written the way the API writes them */
  async function chain(n: number): Promise<string> {
    const tenant = `audit-${randomUUID().slice(0, 8)}`;
    tenants.push(tenant);
    for (let i = 1; i <= n; i++)
      await withTenant(app, tenant, (trx) =>
        appendAudit(trx, tenant, { userId: 'u1', action: 'test.step', params: { i, note: 'ä ✓' } }),
      );
    return tenant;
  }
  const rows = (tenant: string) => readChain(owner, tenant);
  /** What the API logs as anchors: every tenant's head, taken now */
  const anchorsNow = async (): Promise<Anchor[]> => auditHeads(app);

  /** What an administrator with full database rights could do: recompute every hash. */
  async function rehash(tenant: string) {
    await sql
      .raw(
        `DO $$ DECLARE r audit_log; p text := audit_genesis('${tenant}'); BEGIN
           FOR r IN SELECT * FROM audit_log WHERE tenant = '${tenant}' ORDER BY seq LOOP
             r.prev_hash := p;
             r.hash := encode(sha256(convert_to(p || E'\\n' || audit_canonical(r), 'UTF8')), 'hex');
             UPDATE audit_log SET prev_hash = r.prev_hash, hash = r.hash
               WHERE tenant = r.tenant AND seq = r.seq;
             p := r.hash;
           END LOOP; END $$`,
      )
      .execute(owner);
  }

  it('an untouched chain verifies, starting from the tenant’s genesis', async () => {
    const t = await chain(3);
    const r = await rows(t);
    expect(r.map((x) => x.seq)).toEqual([1, 2, 3]);
    expect(verifyChain(t, r, await anchorsNow())).toMatchObject({ ok: true, rows: 3 });
  });

  it('parallel appends still form one chain (per-tenant lock)', async () => {
    const t = await chain(0);
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        withTenant(app, t, (trx) =>
          appendAudit(trx, t, { userId: `u${i}`, action: 'test.parallel', params: { i } }),
        ),
      ),
    );
    const r = await rows(t);
    expect(r).toHaveLength(12);
    expect(verifyChain(t, r)).toMatchObject({ ok: true });
  });

  it('detects a changed row', async () => {
    const t = await chain(4);
    await sql`UPDATE audit_log SET params = '{"i": 99}' WHERE tenant = ${t} AND seq = 2`.execute(
      owner,
    );
    expect(verifyChain(t, await rows(t))).toEqual({
      ok: false,
      seq: 2,
      problem: 'row content does not match its hash (changed)',
    });
  });

  it('detects a row removed from the middle', async () => {
    const t = await chain(4);
    await sql`DELETE FROM audit_log WHERE tenant = ${t} AND seq = 2`.execute(owner);
    expect(verifyChain(t, await rows(t))).toMatchObject({ ok: false, seq: 2 });
  });

  it('detects removed newest rows, but only with an anchor', async () => {
    const t = await chain(4);
    const anchors = await anchorsNow();
    await sql`DELETE FROM audit_log WHERE tenant = ${t} AND seq >= 3`.execute(owner);
    const r = await rows(t);
    expect(verifyChain(t, r)).toMatchObject({ ok: true }); // the chain alone cannot tell
    expect(verifyChain(t, r, anchors)).toMatchObject({ ok: false, seq: 4 });
  });

  it('detects a rewritten chain, but only with an anchor', async () => {
    const t = await chain(4);
    const anchors = await anchorsNow();
    await sql`UPDATE audit_log SET params = '{"i": 99}' WHERE tenant = ${t} AND seq = 2`.execute(
      owner,
    );
    await rehash(t);
    const r = await rows(t);
    expect(verifyChain(t, r)).toMatchObject({ ok: true }); // internally consistent again
    expect(verifyChain(t, r, anchors)).toEqual({
      ok: false,
      seq: 4,
      problem: 'differs from its anchor: chain rewritten',
    });
  });

  it('the app role cannot write audit rows except through append_audit', async () => {
    const t = await chain(1);
    for (const statement of [
      sql`INSERT INTO audit_log VALUES (${t}, 9, now(), 'u', 'x', '{}', 'p', 'h')`,
      sql`UPDATE audit_log SET action = 'x' WHERE tenant = ${t}`,
      sql`DELETE FROM audit_log WHERE tenant = ${t}`,
    ])
      await expect(withTenant(app, t, (trx) => statement.execute(trx))).rejects.toThrow(
        /permission denied/,
      );
  });

  it('a request cannot write to another tenant’s chain', async () => {
    const t = await chain(1);
    await expect(
      withTenant(app, t, (trx) =>
        appendAudit(trx, 'someone-else', { userId: 'u', action: 'x', params: {} }),
      ),
    ).rejects.toThrow(/does not match the transaction tenant/);
  });

  it('a tenant reads only its own audit rows', async () => {
    const a = await chain(2);
    const b = await chain(1);
    const seen = await withTenant(app, b, (trx) =>
      trx.selectFrom('audit_log').select('tenant').execute(),
    );
    expect(seen.map((r) => r.tenant)).toEqual([b]);
    expect(a).not.toBe(b);
  });

  it('a scenario run writes its audit row in the same transaction', async () => {
    const t = await chain(0);
    const id = randomUUID();
    const run = {
      id,
      tenant: t,
      asOf: new Date(),
      engineVersion: 'test',
      assumptions: { shock: 'CN' },
      result: {},
      createdBy: 'u1',
    };
    await insertScenarioRun(app, run);
    const [row] = await rows(t);
    expect(JSON.parse(row!.canonical)).toMatchObject({
      action: 'scenario.run',
      user: 'u1',
      params: { runId: id, assumptions: { shock: 'CN' } },
    });
    // The same id again fails, and leaves no audit row behind.
    await expect(insertScenarioRun(app, run)).rejects.toThrow();
    expect(await rows(t)).toHaveLength(1);
  });
});
