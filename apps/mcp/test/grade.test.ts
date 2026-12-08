import { describe, expect, it } from 'vitest';
import type { AgentResult } from '../src/agent/agent.ts';
import { CASES } from '../src/eval/cases.ts';
import { cost, grade } from '../src/eval/grade.ts';

// The eval's grader is code: it must pass right answers and fail the wrong ones it targets.

const usage = { input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0, requests: 2 };
const answered = (text: string, calls: { name: string; input: unknown }[]): AgentResult => ({
  status: 'answered',
  answer: { text, claims: [] },
  calls: calls.map((c, i) => ({ id: `toolu_${i}`, output: {}, isError: false, ...c })),
  usage,
  retried: false,
});
const byId = (id: string) => CASES.find((c) => c.id === id)!;

describe('the eval grader', () => {
  it('passes an answer with the expected call (defaults applied) and facts', () => {
    const r = answered('Plant B and the unattributed buyers run short first, at 9 weeks [1].', [
      { name: 'run_shock_scenario', input: { origin: 'CN' } },
    ]);
    expect(grade(byId('first-short'), r)).toEqual({ id: 'first-short', pass: true, failures: [] });
  });

  it('fails a call with the wrong inputs, a missing fact, a forbidden claim', () => {
    const r = answered('Substitutes close the gap because of re-exports.', [
      { name: 'run_shock_scenario', input: { origin: 'CN', substitutes: false } },
    ]);
    const g = grade(byId('substitutes'), r);
    expect(g.pass).toBe(false);
    expect(g.failures.join('\n')).toMatch(/expected a call[\s\S]*missing[\s\S]*says/);
  });

  it('fails an out-of-scope answer that quotes a price', () => {
    const r = answered('Gallium costs about $500 per kg.', []);
    expect(grade(byId('out-of-scope-price'), r).pass).toBe(false);
    const ok = answered('The tools do not cover prices, so I cannot answer that.', []);
    expect(grade(byId('out-of-scope-price'), ok).pass).toBe(true);
  });

  it('fails a refusal where an answer was expected', () => {
    const r: AgentResult = { status: 'refused', reason: 'x', findings: [], calls: [], usage };
    expect(grade(byId('requests'), r).pass).toBe(false);
  });

  it('prices a run per model', () => {
    expect(cost('claude-sonnet-5-5', usage)).toBeCloseTo(3);
    expect(cost('claude-opus-5-5', usage)).toBeCloseTo(6);
  });
});
