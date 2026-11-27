import type { Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { columns, marketBalance } from '../src/index.ts';

describe('columns', () => {
  it('follows the material flow, whatever the start', () => {
    const c = columns(
      ['CN', 'JP', 'DE', 'plantA', 'wafers', 'radar'],
      [
        { from: 'CN', to: 'DE' },
        { from: 'JP', to: 'DE' },
        { from: 'DE', to: 'plantA' },
        { from: 'plantA', to: 'wafers' },
        { from: 'wafers', to: 'radar' },
      ],
    );
    expect([
      c.get('CN'),
      c.get('JP'),
      c.get('DE'),
      c.get('plantA'),
      c.get('wafers'),
      c.get('radar'),
    ]).toEqual([0, 0, 1, 2, 3, 4]);
  });

  it('uses the longest path when paths differ in length', () => {
    const c = columns(
      ['a', 'b', 'c'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'c' },
      ],
    );
    expect(c.get('c')).toBe(2);
  });

  it('terminates on a cycle and places every node', () => {
    const c = columns(
      ['a', 'b', 'c'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'c', to: 'a' },
      ],
    );
    expect(c.size).toBe(3);
    expect(new Set(c.values()).size).toBe(3);
  });

  it('ignores links to nodes outside the shown subgraph', () => {
    const c = columns(
      ['a', 'b'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'hidden' },
      ],
    );
    expect([...c.keys()].sort()).toEqual(['a', 'b']);
  });
});

function kg(p10: number, p50 = p10, p90 = p50, over: Partial<Quantity> = {}): Quantity {
  return {
    p10,
    p50,
    p90,
    unit: 'kg/month',
    confidence: 0.95,
    basis: 'reported',
    synthetic: false,
    source: { id: 'eurostat-comext', name: 'Eurostat Comext' },
    period: { start: '2026-09-01', end: '2026-09-30', fromSource: true },
    receivedAt: '2026-11-13T08:58:02Z',
    ...over,
  };
}

describe('marketBalance', () => {
  it('leaves an unattributed remainder when known draws are smaller', () => {
    const b = marketBalance(
      'DE',
      [kg(600), kg(400)],
      [kg(350), kg(250, 250, 250, { synthetic: true })],
    )!;
    expect(b.residual.p50).toBe(400);
    expect(b.inflow.synthetic).toBe(true); // any synthetic input marks the result
    expect(b.residual.basis).toBe('derived');
  });

  it('keeps a negative residual: draws above inflow come from stock or unseen supply', () => {
    const b = marketBalance('DE', [kg(100)], [kg(700)])!;
    expect(b.residual.p50).toBe(-600);
  });

  it('subtracts ranges as intervals', () => {
    const b = marketBalance('DE', [kg(90, 100, 110)], [kg(40, 50, 60)])!;
    expect([b.residual.p10, b.residual.p50, b.residual.p90]).toEqual([30, 50, 70]);
  });

  it('gives no balance without any known inflow', () => {
    expect(marketBalance('DE', [], [kg(10)])).toBeNull();
  });
});
