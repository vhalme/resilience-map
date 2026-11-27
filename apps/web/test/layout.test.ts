import type { NetworkResponseBody, Quantity } from '@resmap/shared';
import { describe, expect, it } from 'vitest';
import { NODE_W, place, strokeWidth } from '../src/network/layout.ts';

const q = (p: number): Quantity => ({
  p10: p,
  p50: p,
  p90: p,
  unit: 'kg/month',
  confidence: 0.95,
  basis: 'reported',
  synthetic: false,
  source: { id: 's', name: 's' },
  period: { start: '2026-09-01', end: '2026-09-30', fromSource: true },
  receivedAt: '2026-11-13T08:58:02Z',
});
const n = (id: string, column: number) => ({
  id,
  kind: 'market' as const,
  country: 'XX',
  name: id,
  material: 'gallium',
  company: null,
  sector: null,
  synthetic: false,
  column,
});

const body: NetworkResponseBody = {
  start: 'DE',
  month: '2026-09',
  nodes: [n('small', 0), n('big', 0), n('DE', 1), n('wafers', 4)],
  edges: [
    {
      id: 'a',
      from: 'small',
      to: 'DE',
      material: 'gallium',
      kind: 'trade',
      synthetic: false,
      volume: q(10),
    },
    {
      id: 'b',
      from: 'big',
      to: 'DE',
      material: 'gallium',
      kind: 'trade',
      synthetic: false,
      volume: q(500),
    },
  ],
  balances: [],
};

describe('place', () => {
  it('skips empty columns and puts the largest flow first', () => {
    const { nodes } = place(body);
    expect(nodes.get('big')!.y).toBeLessThan(nodes.get('small')!.y);
    // columns 0, 1, 4 become positions 0, 1, 2
    expect(nodes.get('wafers')!.x - nodes.get('DE')!.x).toBe(
      nodes.get('DE')!.x - nodes.get('big')!.x,
    );
    expect(nodes.get('DE')!.x).toBeGreaterThan(nodes.get('big')!.x + NODE_W);
  });
});

describe('strokeWidth', () => {
  it('grows with the square root and stays visible', () => {
    expect(strokeWidth(0, 100)).toBe(1);
    expect(strokeWidth(100, 100)).toBeCloseTo(11.5);
    expect(strokeWidth(25, 100)).toBeCloseTo(6.5);
  });
});
