import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { QuantitySchema, findBareNumbers, isPointValue, plainNumber } from '../src/index.ts';

const valid = {
  p10: 30,
  p50: 31,
  p90: 34,
  unit: 't/month',
  confidence: 0.87,
  basis: 'derived',
  synthetic: true,
  source: { id: 'fixture', name: 'Fixture generator' },
  period: { start: '2026-10-01', end: '2026-10-31', fromSource: true },
  receivedAt: '2026-11-15T09:00:00Z',
};

describe('QuantitySchema', () => {
  it('accepts a well-formed quantity', () => {
    expect(QuantitySchema.parse(valid)).toEqual(valid);
  });

  it('rejects a range out of order', () => {
    expect(QuantitySchema.safeParse({ ...valid, p10: 35 }).success).toBe(false);
  });

  it('rejects confidence outside 0..1', () => {
    expect(QuantitySchema.safeParse({ ...valid, confidence: 1.2 }).success).toBe(false);
  });

  it('rejects "synthetic" as a basis: it is a separate flag (ADR 0009)', () => {
    expect(QuantitySchema.safeParse({ ...valid, basis: 'synthetic' }).success).toBe(false);
  });

  it('rejects a period that ends before it starts', () => {
    const period = { start: '2026-11-01', end: '2026-10-01', fromSource: true };
    expect(QuantitySchema.safeParse({ ...valid, period }).success).toBe(false);
  });

  it('knows a point value from a range', () => {
    expect(isPointValue({ p10: 17, p50: 17, p90: 17 })).toBe(true);
    expect(isPointValue(valid)).toBe(false);
  });
});

describe('findBareNumbers', () => {
  it('passes a schema whose numbers are all quantities', () => {
    const schema = z.object({ imports: QuantitySchema, items: z.array(QuantitySchema) });
    expect(findBareNumbers(schema)).toEqual([]);
  });

  it('reports a bare number with its path', () => {
    const schema = z.object({ market: z.object({ imports: z.number() }) });
    expect(findBareNumbers(schema)).toEqual(['$.market.imports']);
  });

  it('reports bare numbers inside arrays, records and unions', () => {
    const schema = z.object({
      list: z.array(z.number()),
      byCountry: z.record(z.string(), z.number().int()),
      either: z.union([z.string(), z.number()]),
    });
    expect(findBareNumbers(schema)).toHaveLength(3);
  });

  it('allows an explicit plain number', () => {
    const schema = z.object({ weekIndex: plainNumber('week index, not a quantity') });
    expect(findBareNumbers(schema)).toEqual([]);
  });

  it('refuses a plain number without a reason', () => {
    expect(() => plainNumber(' ')).toThrow();
  });
});
