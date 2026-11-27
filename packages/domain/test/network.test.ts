import type { Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { marketBalance, materialStages, reachable, stageColumn } from '../src/index.ts';

describe('reachable', () => {
  const links = [
    { from: 'CN', to: 'DE' },
    { from: 'DE', to: 'plantA' },
    { from: 'plantA', to: 'wafers' },
  ];
  it('follows links both ways up to n steps', () => {
    expect([...reachable('plantA', links, 1)].sort()).toEqual(['DE', 'plantA', 'wafers']);
    expect([...reachable('plantA', links, 2)].sort()).toEqual(['CN', 'DE', 'plantA', 'wafers']);
  });
  it('terminates on a cycle', () => {
    const cycle = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ];
    expect(reachable('a', cycle, 3).size).toBe(3);
  });
});

describe('materialStages', () => {
  it('orders materials along input_to links', () => {
    const s = materialStages(
      ['gallium', 'gaas_wafer', 'rf_amplifier'],
      [
        { from: 'gallium', to: 'gaas_wafer' },
        { from: 'gaas_wafer', to: 'rf_amplifier' },
      ],
    );
    expect([s.get('gallium'), s.get('gaas_wafer'), s.get('rf_amplifier')]).toEqual([0, 1, 2]);
  });
  it('stays bounded on a cycle', () => {
    const s = materialStages(
      ['a', 'b'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
    );
    expect(Math.max(...s.values())).toBeLessThan(2);
  });
});

describe('stageColumn', () => {
  const stages = new Map([
    ['gallium', 0],
    ['gaas_wafer', 1],
  ]);
  const col = (kind: 'market' | 'site', country: string, material: string) =>
    stageColumn({ id: 'x', kind, country, material }, 'DE', stages);
  it('puts origins, the focus market and its users in successive columns', () => {
    expect([col('market', 'CN', 'gallium'), col('market', 'NL', 'gallium')]).toEqual([0, 0]);
    expect(col('market', 'DE', 'gallium')).toBe(1);
    expect(col('site', 'DE', 'gallium')).toBe(2);
    expect(col('market', 'DE', 'gaas_wafer')).toBe(4);
    expect(col('site', 'DE', 'gaas_wafer')).toBe(5);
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
    expect(b.residual.basis).toBe('derived');
  });

  it('keeps real inflow real when the known draws are synthetic', () => {
    const b = marketBalance(
      'DE',
      [kg(918)],
      [kg(731, 731, 731, { synthetic: true, confidence: 0.9 })],
    )!;
    expect(b.inflow.synthetic).toBe(false);
    expect(b.inflow.confidence).toBe(0.95);
    expect(b.knownDraws.synthetic).toBe(true);
    expect(b.residual.synthetic).toBe(true); // combines both, so it is partly invented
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
