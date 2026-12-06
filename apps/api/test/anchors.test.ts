import { describe, expect, it, vi } from 'vitest';
import { ANCHOR_FIELD, startAnchoring } from '../src/audit/anchors.ts';

describe('audit anchors (ADR 0018)', () => {
  it('logs every tenant’s head at once and then on each interval', async () => {
    vi.useFakeTimers();
    const info = vi.fn();
    const stop = startAnchoring({
      heads: () =>
        Promise.resolve([
          { tenant: 'a', seq: 3, hash: 'h3' },
          { tenant: 'b', seq: 1, hash: 'h1' },
        ]),
      log: { info, warn: vi.fn() },
      intervalMs: 60_000,
      now: () => new Date('2026-12-06T10:00:00Z'),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(info).toHaveBeenCalledTimes(2);
    const anchor = {
      [ANCHOR_FIELD]: { tenant: 'a', seq: 3, hash: 'h3', at: '2026-12-06T10:00:00.000Z' },
    };
    expect(info).toHaveBeenCalledWith(anchor, JSON.stringify(anchor));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(info).toHaveBeenCalledTimes(4);
    stop();
    vi.useRealTimers();
  });

  it('a failed anchor is logged as a warning, not thrown', async () => {
    const warn = vi.fn();
    const stop = startAnchoring({
      heads: () => Promise.reject(new Error('db down')),
      log: { info: vi.fn(), warn },
      intervalMs: 60_000,
    });
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    stop();
  });
});
