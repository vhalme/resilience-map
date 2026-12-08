import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { b64url, fromB64url } from '../encoding.ts';
import { randomHpkeKeyPair } from '../hpke.ts';
import { peerKeyPairFromSecret, type AggregatorList, type Party } from '../protocol.ts';
import { kidOf, signingKeyFromSeed } from '../sign.ts';

/**
 * Generates local development keys into .env (never committed) (PROTOCOL.md 3):
 * - one request-signing key per demo tenant (ADR 0005, decision 5);
 * - per aggregator: HPKE, signing and peer keys; B's certification key;
 * - AGGREGATOR_LIST, the public aggregator list everyone pins (ADR 0020, decision 6);
 * - GOVERNMENT_PUBLIC_KEYS, the tenants' public keys the aggregators pin;
 * - PLATFORM_API_KEY, the key ingest presents to the corporate platform stand-in.
 *
 * Adds only what is missing, so an existing .env keeps its keys; drops the pre-shared
 * AGGREGATOR_K_AB that `K_AB` derivation replaced. Production keys live in a KMS or HSM.
 */
const path = new URL('../../../../.env', import.meta.url);
const text = await readFile(path, 'utf8').catch(() => '');
const env = new Map<string, string>();
for (const line of text.split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (m) env.set(m[1]!, m[2]!.replace(/^'(.*)'$/, '$1'));
}

const added: string[] = [];
const seed = () => b64url(randomBytes(32));
const ensure = (name: string, make: () => string) => {
  if (!env.has(name)) {
    env.set(name, make());
    added.push(name);
  }
  return env.get(name)!;
};

ensure('TENANT_SIGNING_KEYS', () =>
  JSON.stringify({
    'demo-economy': { organisation: 'Demo economy ministry (synthetic)', seed: seed() },
    'demo-stockpile': { organisation: 'Demo stockpiling agency (synthetic)', seed: seed() },
  }),
);
for (const party of ['A', 'B'] as const) {
  if (!env.has(`AGGREGATOR_${party}_HPKE_PRIVATE`)) {
    const kp = await randomHpkeKeyPair();
    env.set(`AGGREGATOR_${party}_HPKE_PUB`, b64url(kp.public));
    env.set(`AGGREGATOR_${party}_HPKE_PRIVATE`, b64url(kp.private));
    added.push(`AGGREGATOR_${party}_HPKE_PUB`, `AGGREGATOR_${party}_HPKE_PRIVATE`);
  }
  ensure(`AGGREGATOR_${party}_SIGN_SEED`, seed);
  ensure(`AGGREGATOR_${party}_PEER_PRIVATE`, seed);
}
ensure('CERTIFICATION_SEED', seed);

const OPERATORS: Record<Party, string> = {
  A: 'Demo platform operator (synthetic)',
  B: 'Demo statistical office (synthetic)',
};
const entry = (party: Party) => {
  const hpkePub = fromB64url(env.get(`AGGREGATOR_${party}_HPKE_PUB`)!);
  const signing = signingKeyFromSeed(fromB64url(env.get(`AGGREGATOR_${party}_SIGN_SEED`)!));
  const peer = peerKeyPairFromSecret(fromB64url(env.get(`AGGREGATOR_${party}_PEER_PRIVATE`)!));
  return {
    operator: OPERATORS[party],
    hpke_pub: b64url(hpkePub),
    hpke_kid: kidOf(hpkePub),
    sign_pub: b64url(signing.public),
    sign_kid: signing.kid,
    peer_pub: b64url(peer.public),
  };
};
const certification = signingKeyFromSeed(fromB64url(env.get('CERTIFICATION_SEED')!));
const list: AggregatorList = {
  type: 'aggregator_list',
  v: '1',
  issued_at: new Date().toISOString(),
  aggregators: { A: entry('A'), B: entry('B') },
  certification: { pub: b64url(certification.public), kid: certification.kid },
};
// Rebuilt whenever a key it lists was added, so it always matches the keys
const listKeysAdded = added.length > 0;
if (!env.has('AGGREGATOR_LIST') || listKeysAdded) {
  env.set('AGGREGATOR_LIST', JSON.stringify(list));
  if (!added.includes('AGGREGATOR_LIST')) added.push('AGGREGATOR_LIST');
}

// The ingest's bearer key for the corporate platform stand-in (ADR 0021 decision 5)
ensure('PLATFORM_API_KEY', seed);

// The tenants' public keys only, which the aggregators pin (PROTOCOL.md 3): they never get
// a seed, so an aggregator cannot sign a request
const tenants = JSON.parse(env.get('TENANT_SIGNING_KEYS')!) as Record<
  string,
  { organisation: string; seed: string }
>;
const governmentPublic = JSON.stringify(
  Object.fromEntries(
    Object.entries(tenants).map(([tenant, t]) => [
      tenant,
      {
        organisation: t.organisation,
        pub: b64url(signingKeyFromSeed(fromB64url(t.seed)).public),
      },
    ]),
  ),
);
if (env.get('GOVERNMENT_PUBLIC_KEYS') !== governmentPublic) {
  env.set('GOVERNMENT_PUBLIC_KEYS', governmentPublic);
  added.push('GOVERNMENT_PUBLIC_KEYS');
}

const dropped = env.delete('AGGREGATOR_K_AB');
if (added.length === 0 && !dropped) {
  console.log('.env already has every protocol key; nothing to do');
} else {
  // Keep every other line as it was; rewrite only the protocol keys we manage
  const managed = new Set([...added, 'AGGREGATOR_K_AB', 'AGGREGATOR_LIST']);
  const kept = text
    .split('\n')
    .filter((line) => !managed.has(/^([A-Z0-9_]+)=/.exec(line)?.[1] ?? ''))
    .filter((line) => !line.startsWith('# Protocol keys'))
    // no runs of blank lines where removed blocks were
    .filter((line, i, all) => line !== '' || all[i - 1] !== '');
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  const quote = (v: string) => (v.startsWith('{') ? `'${v}'` : v);
  const lines = [...managed]
    .filter((name) => env.has(name))
    .map((name) => `${name}=${quote(env.get(name)!)}`);
  await writeFile(
    path,
    [
      ...kept,
      '',
      '# Protocol keys (PROTOCOL.md 3), generated by `pnpm keys:dev`. Local only.',
      ...lines,
      '',
    ].join('\n'),
  );
  console.log(
    `.env: added ${added.join(', ') || 'nothing'}${dropped ? '; dropped AGGREGATOR_K_AB' : ''}`,
  );
}
