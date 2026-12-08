import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDb,
  getDataRequest,
  insertDataRequest,
  listDataRequests,
  ownerRequests,
  readChain,
  targetGroupOwners,
  type Database,
} from '../src/index.ts';

// SPEC C4 storage: requests per tenant under row-level security, audited in the same
// transaction, never recording who was invited; target groups from the site layer.
const ownerUrl = process.env.DATABASE_URL_OWNER;
const appUrl = process.env.DATABASE_URL;
const enabled = Boolean(ownerUrl && appUrl);
if (!enabled && process.env.CI) throw new Error('CI must run the db tests');

describe.skipIf(!enabled)('data requests (Postgres)', () => {
  let owner: Kysely<Database>;
  let app: Kysely<Database>;
  const tag = randomUUID().slice(0, 8);
  const material = `testmat${tag}`;
  const A = `req-a-${tag}`;
  const B = `req-b-${tag}`;
  const companies = ['x', 'y', 'z'].map((c) => `company:${tag}-${c}`);

  beforeAll(async () => {
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
    await sql`INSERT INTO material (id, name, kind, unit) VALUES (${material}, 'Test material', 'commodity', 'kg')`.execute(
      owner,
    );
    for (const [i, c] of companies.entries()) {
      await sql`INSERT INTO company (id, name, country, synthetic) VALUES (${c}, ${`Test ${i}`}, 'XT', true)`.execute(
        owner,
      );
      const site = `site:${tag}-${i}`;
      const sector = i === 2 ? 'defence' : 'semiconductors';
      await sql`INSERT INTO node (id, kind, country, company_id, sector_id, name, synthetic)
                VALUES (${site}, 'site', 'XT', ${c}, ${sector}, ${`Test site ${i}`}, true)`.execute(
        owner,
      );
      await sql`INSERT INTO site_material (site_id, material_id, role) VALUES (${site}, ${material}, 'consumes')`.execute(
        owner,
      );
    }
  });

  afterAll(async () => {
    await sql`DELETE FROM data_request WHERE tenant IN (${A}, ${B})`.execute(owner);
    await sql`DELETE FROM audit_log WHERE tenant IN (${A}, ${B})`.execute(owner);
    await sql`DELETE FROM site_material WHERE material_id = ${material}`.execute(owner);
    await sql`DELETE FROM node WHERE id LIKE ${`site:${tag}-%`}`.execute(owner);
    await sql`DELETE FROM company WHERE id LIKE ${`company:${tag}-%`}`.execute(owner);
    await sql`DELETE FROM material WHERE id = ${material}`.execute(owner);
    await Promise.all([owner.destroy(), app.destroy()]);
  });

  it('a target group lists the companies with sites in it, sorted, optionally by sector', async () => {
    expect(await targetGroupOwners(app, `group:XT:${material}`)).toEqual(companies);
    expect(await targetGroupOwners(app, `group:XT:${material}:defence`)).toEqual([companies[2]]);
    expect(await targetGroupOwners(app, `group:DE:${material}`)).toEqual([]);
    expect(await targetGroupOwners(app, 'not a group')).toEqual([]);
  });

  it('stores a request for its tenant only, with an audit row that names no organisation', async () => {
    const id = randomUUID();
    await insertDataRequest(app, {
      id,
      tenant: A,
      createdBy: 'user-a',
      request: { request_id: id },
      invitation: { owner_ids: companies },
      audit: { requestId: id, invited: '3' },
    });
    expect((await getDataRequest(app, id, A))?.created_by).toBe('user-a');
    expect(await getDataRequest(app, id, B)).toBeUndefined();
    expect(await listDataRequests(app, B)).toEqual([]);
    const [row] = await readChain(owner, A);
    expect(JSON.parse(row!.canonical)).toMatchObject({
      action: 'request.create',
      params: { invited: '3' },
    });
    expect(row!.canonical).not.toContain(tag + '-x');
  });

  it('requests are append-only for the app role', async () => {
    const r = sql`UPDATE data_request SET created_by = 'x'`.execute(app);
    await expect(r).rejects.toThrow(/permission denied/);
  });

  it('owner inbox: across tenants, only for invited organisations, never the invitation', async () => {
    const id = randomUUID();
    const late = randomUUID();
    const deadline = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    await insertDataRequest(app, {
      id,
      tenant: B,
      createdBy: 'user-b',
      request: { request_id: id, deadline: deadline(7) },
      invitation: { owner_ids: [companies[0], companies[1]] },
      audit: { requestId: id, invited: '2' },
    });
    // closed more than 30 days ago: out of the inbox
    await insertDataRequest(app, {
      id: late,
      tenant: B,
      createdBy: 'user-b',
      request: { request_id: late, deadline: deadline(-31) },
      invitation: { owner_ids: [companies[0]] },
      audit: { requestId: late, invited: '1' },
    });
    const inbox = await ownerRequests(app, companies[0]!);
    expect(inbox.map((r) => r.id)).toEqual([id]);
    expect(inbox[0]!.request).toMatchObject({ request_id: id });
    expect(await ownerRequests(app, companies[2]!)).toEqual([]);
  });
});
