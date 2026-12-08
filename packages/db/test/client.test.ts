import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { createDb } from '../src/index.ts';

// A database restart or failover kills idle pooled connections. pg reports that as an
// 'error' event on the pool; unhandled, it ended the API process (seen when Postgres was
// recreated, 2026-12-08). The pool must survive and reconnect on the next query.
const ownerUrl = process.env.DATABASE_URL_OWNER;
const appUrl = process.env.DATABASE_URL;
const enabled = Boolean(ownerUrl && appUrl);

describe.skipIf(!enabled)('database client (Postgres)', () => {
  it('survives its idle connection being terminated, and reconnects', async () => {
    const app = createDb(appUrl!);
    const owner = createDb(ownerUrl!);
    try {
      const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(app);
      await sql`SELECT pg_terminate_backend(${rows[0]!.pid})`.execute(owner);
      await new Promise((r) => setTimeout(r, 200)); // let the pool see the connection die
      const after = await sql<{ one: number }>`SELECT 1 AS one`.execute(app);
      expect(after.rows[0]!.one).toBe(1);
    } finally {
      await app.destroy();
      await owner.destroy();
    }
  });
});
