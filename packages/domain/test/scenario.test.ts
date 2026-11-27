import { describe, expect, it } from 'vitest';
import { simulateWithBounds, spread, weeklyFromMonthly, type SimInput } from '../src/index.ts';

describe('weeklyFromMonthly', () => {
  it('turns a monthly mean into a weekly rate', () => {
    expect(weeklyFromMonthly([52, 52, 52])).toBeCloseTo(12);
    expect(weeklyFromMonthly([])).toBe(0);
  });
});

describe('simulateWithBounds', () => {
  const input: SimInput = {
    markets: [{ id: 'ga', stage: 0 }],
    inflows: [{ id: 'cn', to: 'ga', weekly: 10 }],
    sites: [{ id: 's', drawsFrom: 'ga', demand: 10, stock: 40, priority: false }],
    shock: { inflows: [{ id: 'cn', share: 1 }], remaining: 0, fromWeek: 0, weeks: null },
    rule: 'pro_rata',
    horizon: 12,
  };

  it('less stock runs out earlier, more stock later', () => {
    const r = simulateWithBounds(input);
    // 10 kg/week of demand, no supply: stock lasts floor(stock / 10) full weeks
    expect(r.central.timeToSurvive.s).toBe(4); // 40 kg
    expect(r.low.timeToSurvive.s).toBe(2); // 28 kg
    expect(r.high.timeToSurvive.s).toBe(5); // 52 kg
  });

  it('spreads a value into an ordered range', () => {
    expect(spread(5, 7, 3)).toEqual([3, 5, 7]);
  });
});
