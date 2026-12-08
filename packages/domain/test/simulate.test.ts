import { describe, expect, it } from 'vitest';
import { allocate, customerShare, rampSchedule, simulate, type SimInput } from '../src/index.ts';

/**
 * The acceptance criteria of SPEC C2, one test each, on a small invented network:
 *   China (60/wk) + Japan (40/wk) -> DE gallium -> plant (60/wk) and others (40/wk)
 *   plant -> DE wafers -> radar (priority, 30/wk) and telecom (30/wk)
 */
function base(over: Partial<SimInput> = {}): SimInput {
  return {
    markets: [
      { id: 'ga', stage: 0 },
      { id: 'wafer', stage: 1 },
    ],
    inflows: [
      { id: 'cn', to: 'ga', weekly: 60 },
      { id: 'jp', to: 'ga', weekly: 40 },
    ],
    sites: [
      { id: 'plant', drawsFrom: 'ga', demand: 60, stock: 0, priority: false, outputTo: 'wafer' },
      { id: 'others', drawsFrom: 'ga', demand: 40, stock: 0, priority: false },
      { id: 'radar', drawsFrom: 'wafer', demand: 30, stock: 0, priority: true },
      { id: 'telecom', drawsFrom: 'wafer', demand: 30, stock: 0, priority: false },
    ],
    shock: null,
    rule: 'pro_rata',
    horizon: 10,
    ...over,
  };
}

const stopChina = { inflows: [{ id: 'cn', share: 1 }], remaining: 0, fromWeek: 0, weeks: null };
const totalShort = (r: ReturnType<typeof simulate>, week: number) =>
  Object.values(r.weeks[week]!.sites).reduce((a, s) => a + s.short, 0);

describe('simulate (SPEC C2 acceptance)', () => {
  it('zero shock gives zero gap', () => {
    const r = simulate(base());
    for (let w = 0; w < 10; w++) expect(totalShort(r, w)).toBeCloseTo(0);
    expect(Object.values(r.timeToSurvive).every((t) => t === null)).toBe(true);
  });

  it('a full shock with zero stock gives a gap equal to the lost inflow from week 0', () => {
    const r = simulate(base({ shock: stopChina }));
    const gaShort = r.weeks[0]!.sites.plant!.short + r.weeks[0]!.sites.others!.short;
    expect(gaShort).toBeCloseTo(60); // China's 60/wk
    expect(r.timeToSurvive.plant).toBe(0);
  });

  it('N weeks of stock delay a site’s gap by exactly N weeks', () => {
    // Cut all gallium supply; "others" (40/wk) holds exactly n weeks of stock.
    const cutAll = {
      inflows: [
        { id: 'cn', share: 1 },
        { id: 'jp', share: 1 },
      ],
      remaining: 0,
      fromWeek: 0,
      weeks: null,
    };
    for (const n of [1, 3, 5]) {
      const sites = base().sites.map((s) => (s.id === 'others' ? { ...s, stock: 40 * n } : s));
      const r = simulate(base({ sites, shock: cutAll }));
      expect(r.timeToSurvive.others).toBe(n);
      expect(r.timeToSurvive.plant).toBe(0); // no stock: short at once
    }
  });

  it('pro rata gives every buyer of a market the same relative loss', () => {
    const r = simulate(base({ shock: stopChina }));
    const w = r.weeks[0]!.sites;
    expect(w.plant!.received / 60).toBeCloseTo(w.others!.received / 40);
    expect(w.plant!.received / 60).toBeCloseTo(0.4);
  });

  it('priority serves priority buyers in full before others get anything', () => {
    const r = simulate(base({ shock: stopChina, rule: 'priority' }));
    const w = r.weeks[0]!.sites;
    // the plant gets 40% of 60 = 24 wafers' worth; radar (priority) needs 30
    expect(w.radar!.received).toBeCloseTo(24);
    expect(w.telecom!.received).toBeCloseTo(0);
  });

  it('conserves gallium content across steps', () => {
    const r = simulate(base({ shock: stopChina }));
    for (const wk of r.weeks) {
      const plant = wk.sites.plant!;
      // what the plant used is exactly what reached the wafer market (yield 1)
      expect(
        wk.markets.wafer!.supply - (r.weeks[wk.week - 1]?.markets.wafer!.leftover ?? 0),
      ).toBeCloseTo(plant.used);
    }
    const demand = { plant: 60, others: 40, radar: 30, telecom: 30 } as Record<string, number>;
    for (const wk of r.weeks)
      for (const [id, s] of Object.entries(wk.sites))
        expect(s.used + s.short).toBeCloseTo(demand[id]!);
  });

  it('a re-exported inflow loses only its share from the origin', () => {
    // Japan's 40/wk is half Chinese metal: stopping China removes 60 + 20 = 80 of 100
    const shock = {
      ...stopChina,
      inflows: [
        { id: 'cn', share: 1 },
        { id: 'jp', share: 0.5 },
      ],
    };
    const r = simulate(base({ shock }));
    expect(r.weeks[0]!.markets.ga!.supply).toBeCloseTo(20);
  });

  it('a shock that ends lets supply recover', () => {
    const r = simulate(base({ shock: { ...stopChina, weeks: 3 } }));
    expect(totalShort(r, 2)).toBeGreaterThan(0);
    expect(totalShort(r, 3)).toBeCloseTo(0);
  });

  it('carries the loss one step down: wafer users are short because the plant is', () => {
    const r = simulate(base({ shock: stopChina }));
    expect(r.weeks[0]!.sites.telecom!.short).toBeGreaterThan(0);
  });

  it('refuses inputs it cannot simulate honestly', () => {
    expect(() => simulate(base({ horizon: 0 }))).toThrow();
    expect(() =>
      simulate(
        base({ sites: [{ id: 'x', drawsFrom: 'nowhere', demand: 1, stock: 0, priority: false }] }),
      ),
    ).toThrow(/unknown market/);
    expect(() =>
      simulate(
        base({
          sites: [
            { id: 'x', drawsFrom: 'wafer', demand: 1, stock: 0, priority: false, outputTo: 'ga' },
          ],
        }),
      ),
    ).toThrow(/downstream/);
    expect(() => simulate(base({ shock: { ...stopChina, remaining: 2 } }))).toThrow();
  });
});

describe('allocate', () => {
  const buyers = [
    { id: 'a', demand: 30, priority: true },
    { id: 'b', demand: 70, priority: false },
  ];
  it('never gives more than demand', () => {
    const m = allocate(500, buyers, 'pro_rata');
    expect([m.get('a'), m.get('b')]).toEqual([30, 70]);
  });
  it('shares priority supply pro rata among priority buyers when short', () => {
    const m = allocate(15, [...buyers, { id: 'c', demand: 30, priority: true }], 'priority');
    expect([m.get('a'), m.get('c'), m.get('b')]).toEqual([7.5, 7.5, 0]);
  });
});

describe('substitution (SPEC C3)', () => {
  // China stops; a substitute source delivers 60/wk from week 2 into the gallium market.
  const withSubstitute = (qualifiedFromWeek: number) =>
    base({
      shock: stopChina,
      inflows: [
        ...base().inflows,
        {
          id: 'sub',
          to: 'ga',
          weekly: 0,
          substitute: true,
          schedule: [0, 0, 60, 60, 60, 60, 60, 60, 60, 60],
        },
      ],
      sites: base().sites.map((s) => (s.drawsFrom === 'ga' ? { ...s, qualifiedFromWeek } : s)),
    });

  it('is not hit by the shock and closes the gap once buyers are qualified', () => {
    const r = simulate(withSubstitute(0));
    expect(totalShort(r, 1)).toBeGreaterThan(0);
    expect(r.weeks[2]!.sites.plant!.short).toBeCloseTo(0);
    expect(r.timeToSurvive.plant).toBe(0);
    expect(r.timeToRecover.plant).toBe(2);
  });

  it('waits for qualification: arrived supply is unusable until then', () => {
    const r = simulate(withSubstitute(5));
    expect(r.weeks[3]!.sites.plant!.short).toBeGreaterThan(0);
    expect(r.weeks[3]!.markets.ga!.substituteUsed).toBe(0);
    expect(r.timeToRecover.plant).toBe(5);
  });

  it('keeps waiting substitute supply for later, not lost', () => {
    const r = simulate(withSubstitute(5));
    // weeks 2-4 deliver 3 x 60 = 180 that no one may use yet
    expect(r.weeks[4]!.markets.ga!.substituteSupply).toBeCloseTo(180);
  });

  it('has no Time to Recover where there was no gap', () => {
    expect(simulate(base()).timeToRecover.plant).toBeNull();
  });
});

// SPEC C3: allocation is deterministic, and a source never gives out more than it has.
describe('allocation is deterministic (SPEC C3)', () => {
  it('the same input gives the same result, and the input is not changed', () => {
    const input = base({
      shock: stopChina,
      inflows: [
        ...base().inflows,
        {
          id: 'sub',
          to: 'ga',
          weekly: 0,
          substitute: true,
          schedule: [0, 0, 60, 60, 60, 60, 60, 60, 60, 60],
        },
      ],
      rule: 'priority',
    });
    const before = structuredClone(input);
    expect(simulate(input)).toEqual(simulate(input));
    expect(input).toEqual(before);
  });
});

describe('a substitute source never gives out more than it has (SPEC C3)', () => {
  // Russian spare capacity sold to three EU markets, plus one non-EU buyer that must not count
  const trade = [
    { origin: 'RU', destination: 'DE', kg: 575 },
    { origin: 'RU', destination: 'FR', kg: 100 },
    { origin: 'RU', destination: 'IT', kg: 25 },
    { origin: 'RU', destination: 'US', kg: 400 },
    { origin: 'TW', destination: 'DE', kg: 327 },
    { origin: 'TW', destination: 'PL', kg: 73 },
  ];
  const destinations = ['DE', 'FR', 'IT', 'PL', 'ES'];

  it('the shares of all EU markets add up to the whole source, never more', () => {
    for (const sources of [['RU'], ['TW'], ['RU', 'TW']]) {
      const total = destinations.reduce((a, d) => a + customerShare(trade, sources, d).share, 0);
      expect(total).toBeCloseTo(1, 12);
    }
  });

  it('so does the fallback for idle capacity with no EU customers (share of demand)', () => {
    const total = destinations.reduce((a, d) => a + customerShare(trade, ['KZ'], d).share, 0);
    expect(customerShare(trade, ['KZ'], 'DE').method).toBe('demand_share');
    expect(total).toBeLessThanOrEqual(1 + 1e-12);
  });

  it('in any week, the ramp never exceeds the full weekly spare', () => {
    for (const ramp of [0, 1, 8]) {
      const weeks = rampSchedule(100, 4, ramp, 30);
      expect(Math.max(...weeks)).toBeLessThanOrEqual(100);
      expect(weeks.slice(0, 4).every((w) => w === 0)).toBe(true);
    }
  });

  it('a market never draws more substitute supply than has arrived in it', () => {
    const r = simulate(
      base({
        shock: stopChina,
        inflows: [
          ...base().inflows,
          {
            id: 'sub',
            to: 'ga',
            weekly: 0,
            substitute: true,
            schedule: [0, 0, 60, 60, 60, 60, 60, 60, 60, 60],
          },
        ],
      }),
    );
    for (const w of r.weeks) {
      const m = w.markets.ga!;
      expect(m.substituteUsed).toBeLessThanOrEqual(m.substituteSupply + 1e-9);
    }
  });
});
