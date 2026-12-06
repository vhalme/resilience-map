import { describe, expect, it } from 'vitest';
import { anchorsFromLines } from '../src/audit.ts';

describe('reading anchors from log lines (ADR 0018)', () => {
  it('finds anchors in API log lines, with or without a Compose prefix', () => {
    const text = [
      '{"level":30,"msg":"server listening"}',
      '{"level":30,"auditAnchor":{"tenant":"a","seq":3,"hash":"h3","at":"t"},"msg":"audit anchor"}',
      'api-1  | {"level":30,"auditAnchor":{"tenant":"b","seq":1,"hash":"h1"},"msg":"audit anchor"}',
      'api-1  | auditAnchor but not json',
      '{"auditAnchor":{"tenant":"c","seq":"1","hash":"h"}}',
    ].join('\n');
    expect(anchorsFromLines(text)).toEqual([
      { tenant: 'a', seq: 3, hash: 'h3', at: 't' },
      { tenant: 'b', seq: 1, hash: 'h1' },
    ]);
  });
});
