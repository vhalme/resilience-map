import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { unscale, type Request } from '@resmap/crypto';
import { configFromEnv } from '../main/config.ts';
import { enrol } from '../main/enrol.ts';
import { answer } from '../main/answer.ts';
import { fetchInbox } from '../main/inbox.ts';
import { KeyStore, type SecretBox } from '../main/keys.ts';

/**
 * Synthetic owner generator (SPEC C8, ADR 0022 decision 6): answers open requests as the
 * synthetic companies, through the owner client's own code (the same inbox checks,
 * enrolment and answer), so a demo request reaches k answers.
 *
 *   pnpm owners:synthetic [--request <id>] [--except company:a,company:b]
 *
 * Demo tooling only, and different from the app in two ways, both said here:
 * - it signs in with the companies' local passwords (password grant on the
 *   `synthetic-owners` client), where the app uses the browser;
 * - it keeps the synthetic companies' keys in data/synthetic-owners unencrypted, where the
 *   app uses the OS keychain.
 * Its answers are made up (a fixed fraction of the request's maximum per company and
 * request), and every total in the PoC is labelled synthetic.
 */

/** The synthetic companies with owner logins (infra/keycloak/resmap-realm.json) */
const OWNERS: Record<string, string> = {
  'company:demo-wafer-works': 'wafer-works',
  'company:demo-radar-systems': 'radar',
  'company:demo-telecom-devices': 'telecom',
  'company:demo-base-station-integrator': 'integrator',
};

/** Not secret, not protected: synthetic companies' keys on a developer's machine */
const plainBox: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};

const { values: args } = parseArgs({
  options: {
    request: { type: 'string' },
    except: { type: 'string', default: '' },
    data: {
      type: 'string',
      default: new URL('../../../../data/synthetic-owners', import.meta.url).pathname,
    },
  },
});

const config = configFromEnv(process.env);
const issuer = config.issuer;
const keys = new KeyStore(args.data, plainBox);
const except = new Set(args.except.split(',').filter(Boolean));

/** A made-up answer: 0.1% to 1% of the maximum, fixed per company and request */
function syntheticValue(organisation: string, request: Request): string {
  const h = createHash('sha256').update(`${organisation}|${request.request_id}`).digest();
  const fraction = 0.001 + (h.readUInt32BE(0) / 2 ** 32) * 0.009;
  const scale = BigInt(request.scale);
  const scaled = BigInt(Math.round(Number(request.max_value) * fraction * Number(scale)));
  return unscale(scaled, request.scale);
}

async function token(username: string): Promise<string> {
  const res = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'synthetic-owners',
      client_secret: process.env.SYNTHETIC_OWNERS_CLIENT_SECRET ?? 'synthetic-owners-local-secret',
      username,
      password: `${username}-local`,
      scope: 'openid',
    }),
  });
  if (!res.ok) throw new Error(`sign-in as ${username} refused (${res.status})`);
  return ((await res.json()) as { access_token: string }).access_token;
}

/** B's operator issues a code, as for any company (services/aggregator codes CLI) */
function issueCode(organisation: string): string {
  const out = execFileSync(
    'pnpm',
    ['-s', '--filter', '@resmap/aggregator', 'codes', 'issue', organisation, '--days', '1'],
    { encoding: 'utf8' },
  );
  const m = /([A-Z2-7]{4}(?:-[A-Z2-7]{4}){7})/.exec(out);
  if (!m) throw new Error(`no code from B's CLI for ${organisation}`);
  return m[1]!;
}

const answered: { organisation: string; requestId: string; value: string }[] = [];
const problems: string[] = [];

for (const [organisation, username] of Object.entries(OWNERS)) {
  if (except.has(organisation)) continue;
  const inbox = await fetchInbox({ config, accessToken: await token(username), now: new Date() });
  const todo = inbox.filter(
    (c) => c.request && c.item.open && (!args.request || c.item.requestId === args.request),
  );
  if (todo.length === 0) continue;

  const { certificate } = await keys.load(organisation);
  if (!certificate) {
    const r = await enrol({
      organisation,
      typedCode: issueCode(organisation),
      keys,
      bUrl: config.aggregatorUrls.B,
      list: config.list,
    });
    if (!r.ok) {
      problems.push(`${organisation}: enrolment: ${r.error}`);
      continue;
    }
  }
  for (const { request } of todo) {
    const value = syntheticValue(organisation, request!);
    const r = await answer({
      request: request!,
      typedValue: value,
      organisation,
      keys,
      config,
      now: () => new Date(),
    });
    if (r.ok) answered.push({ organisation, requestId: request!.request_id, value });
    else problems.push(`${organisation}: ${r.error}`);
  }
}

for (const a of answered)
  console.log(`${a.organisation} answered ${a.requestId}: ${a.value} (synthetic)`);
for (const p of problems) console.error(p);
// One machine-readable line for tests and scripts
console.log(`RESULT ${JSON.stringify({ answered, problems })}`);
if (problems.length > 0) process.exitCode = 1;
