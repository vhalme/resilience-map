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

// SPEC C1: the three material steps, downstream and upstream, on a fixture with a cycle
// (an amplifier maker's scrap recycled back into the gallium market).
describe('traversal over gallium -> GaAs wafers -> RF amplifiers', () => {
  const chain = [
    { from: 'market:DE:gallium', to: 'site:wafers' },
    { from: 'site:wafers', to: 'market:DE:gaas_wafer' },
    { from: 'market:DE:gaas_wafer', to: 'site:amplifiers' },
    { from: 'site:amplifiers', to: 'market:DE:rf_amplifier' },
    { from: 'site:amplifiers', to: 'site:recycler' },
    { from: 'site:recycler', to: 'market:DE:gallium' }, // closes the cycle
  ];
  const markets = (s: Set<string>) => [...s].filter((n) => n.startsWith('market:')).sort();

  it('reaches all three steps downstream from gallium', () => {
    expect(markets(reachable('market:DE:gallium', chain, 4))).toEqual([
      'market:DE:gaas_wafer',
      'market:DE:gallium',
      'market:DE:rf_amplifier',
    ]);
  });

  it('reaches gallium upstream from the amplifier market, along the chain itself', () => {
    const noRecycling = chain.slice(0, 4); // without the cycle's shortcut
    expect(reachable('market:DE:rf_amplifier', noRecycling, 3).has('market:DE:gallium')).toBe(
      false,
    );
    expect(reachable('market:DE:rf_amplifier', noRecycling, 4).has('market:DE:gallium')).toBe(true);
  });

  it('terminates on the cycle and visits each node once, however many steps', () => {
    expect(reachable('market:DE:gallium', chain, 50).size).toBe(6);
  });

  it('orders the three materials into stages even with the recycling link', () => {
    const s = materialStages(
      ['gallium', 'gaas_wafer', 'rf_amplifier'],
      [
        { from: 'gallium', to: 'gaas_wafer' },
        { from: 'gaas_wafer', to: 'rf_amplifier' },
        { from: 'rf_amplifier', to: 'gallium' },
      ],
    );
    expect(Math.max(...s.values())).toBeLessThanOrEqual(2);
    expect(s.get('gallium')).toBeLessThan(s.get('rf_amplifier')!);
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

// SPEC C1: the balance holds for every market and month, and over-drawn markets are flagged.
describe('market balance across markets and months', () => {
  const v = (p50: number, spread = 0): Quantity => ({
    p10: p50 - spread,
    p50,
    p90: p50 + spread,
    unit: 'kg/month',
    confidence: 0.9,
    basis: 'reported',
    synthetic: false,
    source: { id: 'eurostat-comext', name: 'Eurostat Comext' },
    period: { start: '2026-09-01', end: '2026-09-30', fromSource: true },
    receivedAt: '2026-11-13T00:00:00Z',
  });
  // market, month -> inflows and known draws (invented)
  const cases: [string, number[], number[]][] = [
    ['market:DE:gallium 2026-08', [575, 327, 14], [400, 150]],
    ['market:DE:gallium 2026-09', [100], [300, 50]], // over-drawn
    ['market:FR:gallium 2026-09', [40, 2], []],
    ['market:IT:gallium 2026-09', [10], [10]], // exactly balanced
  ];

  it.each(cases)(
    '%s: inflow = known draws + residual, flagged only when over-drawn',
    (m, ins, outs) => {
      const b = marketBalance(
        m,
        ins.map((x) => v(x, 2)),
        outs.map((x) => v(x, 1)),
      )!;
      expect(b.inflow.p50).toBeCloseTo(b.knownDraws.p50 + b.residual.p50, 9);
      expect(b.residual.p10).toBeLessThanOrEqual(b.residual.p50);
      expect(b.residual.p50).toBeLessThanOrEqual(b.residual.p90);
      const drawn = outs.reduce((a, x) => a + x, 0);
      const supplied = ins.reduce((a, x) => a + x, 0);
      expect(b.flag).toBe(drawn > supplied ? 'draws_exceed_supply' : null);
    },
  );
});
