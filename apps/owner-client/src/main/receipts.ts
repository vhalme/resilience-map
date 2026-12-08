import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Receipt } from '@resmap/crypto';

/**
 * The receipts an organisation got (SPEC C8): proof that each aggregator received its
 * share, signed by that aggregator. They hold ids and times only, never the value, which
 * this app does not keep anywhere.
 */
export class ReceiptStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private file(organisation: string): string {
    return join(this.dir, `receipts-${organisation.replace(/[^a-z0-9._-]/gi, '_')}.json`);
  }

  async list(organisation: string): Promise<Receipt[]> {
    const text = await readFile(this.file(organisation), 'utf8').catch(() => '[]');
    return JSON.parse(text) as Receipt[];
  }

  async add(organisation: string, receipts: Receipt[]): Promise<void> {
    const all = [...(await this.list(organisation)), ...receipts];
    const path = this.file(organisation);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(all, null, 2), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }
}
