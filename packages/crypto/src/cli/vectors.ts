import { readFile, writeFile } from 'node:fs/promises';
import { buildVectors } from '../vectors.ts';

/**
 * Writes protocol/test-vectors/v1.json; with --check, fails if the committed file differs
 * from what the code produces now (PROTOCOL.md 7).
 */
const path = new URL('../../../../protocol/test-vectors/v1.json', import.meta.url);
const text = `${JSON.stringify(await buildVectors(), null, 2)}\n`;
if (process.argv.includes('--check')) {
  const current = await readFile(path, 'utf8').catch(() => '');
  if (current !== text) {
    console.error(
      'protocol/test-vectors/v1.json is out of date: run pnpm --filter @resmap/crypto vectors',
    );
    process.exit(1);
  }
  console.log('test vectors up to date');
} else {
  await writeFile(path, text);
  console.log(`wrote ${path.pathname}`);
}
