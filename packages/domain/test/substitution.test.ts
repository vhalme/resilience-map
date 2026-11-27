import { describe, expect, it } from 'vitest';
import { customerShare, rampSchedule } from '../src/index.ts';

describe('rampSchedule', () => {
  it('waits, ramps linearly, then holds', () => {
    expect(rampSchedule(40, 2, 4, 8)).toEqual([0, 0, 10, 20, 30, 40, 40, 40]);
  });
  it('starts at full without a ramp', () => {
    expect(rampSchedule(5, 1, 0, 3)).toEqual([0, 5, 5]);
  });
});

describe('customerShare', () => {
  // Invented totals: Japan sells 30 to DE and 70 to FR; EU imports from outside: 1000, DE 400
  const trade = [
    { origin: 'JP', destination: 'DE', kg: 30 },
    { origin: 'JP', destination: 'FR', kg: 70 },
    { origin: 'CN', destination: 'DE', kg: 370 },
    { origin: 'CN', destination: 'IT', kg: 530 },
  ];
  it('gives existing customers their past share', () => {
    expect(customerShare(trade, ['JP'], 'DE')).toEqual({
      share: 0.3,
      method: 'existing_customers',
    });
  });
  it('uses the demand share for a source with no EU customers', () => {
    const r = customerShare(trade, ['KZ'], 'DE');
    expect(r.method).toBe('demand_share');
    expect(r.share).toBeCloseTo(400 / 1000);
  });
});
