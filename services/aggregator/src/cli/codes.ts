import { randomBytes } from 'node:crypto';
import { base32, enrolmentCodeHash } from '@resmap/crypto';
import { partyFromEnv } from '../env.ts';
import { createDb, migrateToLatest } from '../postgres/db.ts';
import { postgresStore } from '../postgres/store.ts';

/**
 * B's operator issues one-time enrolment codes (PROTOCOL.md 4, ADR 0020 decision 3):
 *
 *   pnpm --filter @resmap/aggregator codes issue <owner_id> [--days 30]
 *   pnpm --filter @resmap/aggregator codes list
 *
 * The code is printed once and stored only as its SHA-256; it reaches the company through
 * B's own channel (a letter from the statistical office), never through the API side.
 */
const { party, need } = partyFromEnv({ AGGREGATOR_PARTY: 'B', ...process.env });
if (party !== 'B') throw new Error('only aggregator B issues enrolment codes');
const db = createDb(need('AGGREGATOR_B_DATABASE_URL'));
await migrateToLatest(db);
const store = postgresStore(db);

const [command, ownerId, ...rest] = process.argv.slice(2);
try {
  if (command === 'issue' && ownerId) {
    if (!/^[a-z0-9][a-z0-9:._-]{0,127}$/.test(ownerId)) throw new Error(`bad owner id: ${ownerId}`);
    const daysAt = rest.indexOf('--days');
    const days = daysAt >= 0 ? Number(rest[daysAt + 1]) : 30;
    if (!Number.isInteger(days) || days < 1 || days > 365)
      throw new Error('--days must be 1 to 365');
    const code = base32(randomBytes(20));
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + days * 86_400_000);
    await store.issueEnrolmentCode({
      codeHash: enrolmentCodeHash(code),
      ownerId,
      issuedAt,
      expiresAt,
    });
    console.log(`Enrolment code for ${ownerId}, valid until ${expiresAt.toISOString()}:`);
    console.log(`  ${code.match(/.{4}/g)!.join('-')}`);
    console.log('Shown once; only its hash is stored.');
  } else if (command === 'list') {
    for (const c of await store.listEnrolmentCodes())
      console.log(
        `${c.ownerId}\tissued ${c.issuedAt.toISOString()}\t` +
          (c.usedAt ? `used ${c.usedAt.toISOString()}` : `expires ${c.expiresAt.toISOString()}`),
      );
  } else {
    console.error('usage: codes issue <owner_id> [--days N] | codes list');
    process.exitCode = 2;
  }
} finally {
  await db.destroy();
}
