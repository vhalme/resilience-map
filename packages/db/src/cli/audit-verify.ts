import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { sql } from 'kysely';
import { anchorsFromLines, readChain, verifyChain, type Anchor } from '../audit.ts';
import { createDb, requireEnv } from '../client.ts';

/**
 * Verifies the audit chains (ADR 0018): recomputes every hash and link, then checks each
 * chain against anchors kept outside the database.
 *
 *   pnpm audit:verify [--tenant T] [--anchors api.log] [--loki http://localhost:3101]
 *
 * --anchors reads the API's log lines (JSON, as written by the API or `docker compose logs`);
 * --loki asks Loki for them. Exit code 1 if any chain fails. Runs as the database owner,
 * because an operator verifies every tenant; a tenant's admin would verify only their own.
 */
const { values } = parseArgs({
  options: {
    tenant: { type: 'string' },
    anchors: { type: 'string' },
    loki: { type: 'string' },
  },
});

async function anchorsFromLoki(base: string): Promise<Anchor[]> {
  const url = new URL('/loki/api/v1/query_range', base);
  url.searchParams.set('query', '{service_name="resmap-api"} |= "auditAnchor"');
  url.searchParams.set('limit', '5000');
  url.searchParams.set('start', String((Date.now() - 30 * 86_400_000) * 1e6));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Loki answered ${res.status}`);
  const body = (await res.json()) as { data: { result: { values: [string, string][] }[] } };
  return anchorsFromLines(body.data.result.flatMap((s) => s.values.map((v) => v[1])).join('\n'));
}

const anchors: Anchor[] = [
  ...(values.anchors ? anchorsFromLines(await readFile(values.anchors, 'utf8')) : []),
  ...(values.loki ? await anchorsFromLoki(values.loki) : []),
];

const db = createDb(requireEnv('DATABASE_URL_OWNER'));
let failed = false;
try {
  const tenants = values.tenant
    ? [values.tenant]
    : (
        await sql<{
          tenant: string;
        }>`SELECT DISTINCT tenant FROM audit_log ORDER BY tenant`.execute(db)
      ).rows.map((r) => r.tenant);
  if (!values.anchors && !values.loki)
    console.warn('no anchors given: removed newest rows and rewritten chains cannot be detected');
  for (const tenant of tenants) {
    const v = verifyChain(tenant, await readChain(db, tenant), anchors);
    if (v.ok) console.log(`${tenant}: ok, ${v.rows} rows, ${v.anchorsChecked} anchors checked`);
    else {
      failed = true;
      console.log(`${tenant}: FAILED at row ${v.seq}: ${v.problem}`);
    }
  }
} finally {
  await db.destroy();
}
process.exitCode = failed ? 1 : 0;
