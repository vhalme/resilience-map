import { describe, expect, it } from 'vitest';
import { originShares, type TradeTotal } from '../src/index.ts';

// Invented totals over a baseline period.
const trade: TradeTotal[] = [
  { origin: 'CN', destination: 'SK', kg: 900 },
  { origin: 'RU', destination: 'SK', kg: 100 },
  { origin: 'CN', destination: 'NL', kg: 50 },
  { origin: 'TW', destination: 'NL', kg: 150 },
  { origin: 'SK', destination: 'DE', kg: 800 },
  { origin: 'CN', destination: 'DE', kg: 200 },
];

describe('originShares', () => {
  const shares = originShares(trade, ['CN', 'SK', 'NL', 'AT', 'RU'], 'CN');

  it('counts direct imports from the origin in full', () => {
    expect(shares.get('CN')).toEqual({ share: 1, method: 'direct' });
  });

  it('traces a member state’s supply to the origin by its own imports', () => {
    expect(shares.get('SK')!.share).toBeCloseTo(0.9);
    expect(shares.get('NL')!.share).toBeCloseTo(0.25);
    expect(shares.get('SK')!.method).toBe('traced');
  });

  it('falls back to the EU-wide share for a member with no recorded imports', () => {
    // EU imports from outside the EU: CN 900+50+200 = 1150 of 1400 (RU 100, TW 150)
    expect(shares.get('AT')!.share).toBeCloseTo(1150 / 1400);
    expect(shares.get('AT')!.method).toBe('fallback');
  });

  it('treats a non-EU supplier as its own source', () => {
    expect(shares.get('RU')).toEqual({ share: 0, method: 'none' });
  });
});
