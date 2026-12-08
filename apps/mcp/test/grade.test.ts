import { describe, expect, it } from 'vitest';
import type { AgentResult, ToolCaller } from '../src/agent/agent.ts';
import { CASES, nameRe, Oracle } from '../src/eval/cases.ts';
import { cost, grade } from '../src/eval/grade.ts';

// The eval's grader is code: its facts come from the tools, and it must pass right answers
// and fail the wrong ones it targets.

const usage = { input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0, requests: 2 };
const answered = (text: string, calls: { name: string; input: unknown }[]): AgentResult => ({
  status: 'answered',
  answer: { text, claims: [] },
  calls: calls.map((c, i) => ({ id: `toolu_${i}`, output: {}, isError: false, ...c })),
  usage,
  retried: false,
});
const byId = (id: string) => CASES.find((c) => c.id === id)!;

const site = (name: string, kind: string, tts: number | null, stock = 'assumed') => ({
  name,
  kind,
  time_to_survive: tts === null ? null : { p50: tts },
  initial_stock: { kind: stock },
});
const run = (sites: ReturnType<typeof site>[], peak = 80.8) => ({
  assumptions: { horizon_weeks: 26 },
  sites,
  gaps: [
    {
      material: 'gallium',
      peak_short: { p50: peak },
      peak_short_without_substitutes: { p50: 212.1 },
    },
  ],
});
/** A stand-in for the tools: the facts the oracle reads */
const tools = (outputs: Record<string, unknown>): ToolCaller => ({
  list: () => Promise.resolve([]),
  call: (name) => Promise.resolve({ isError: false, structured: outputs[name], text: '' }),
});
const CN = run([
  site('Demo Wafer Works, plant B', 'site', 9),
  site('Demo Wafer Works, plant A', 'site', 13, 'reported'),
  site('Demo Radar Systems', 'site', 26),
  site('Unattributed buyers', 'unattributed', 9),
]);

describe('the eval facts, worked out from the tools', () => {
  it('who runs short first: every site tied for first, and its week', async () => {
    const e = await byId('first-short').expect(new Oracle(tools({ run_shock_scenario: CN })));
    expect(e.numbers).toEqual([9]);
    expect(e.mentions!.map(String)).toEqual([
      '/plant B/i',
      String(nameRe({ name: '', kind: 'unattributed' })),
    ]);
  });

  it('a run where nobody runs short expects the answer to say so', async () => {
    const calm = run([
      site('Demo Wafer Works, plant B', 'site', null),
      site('Demo Radar Systems', 'site', 26),
    ]);
    const e = await byId('half-stop').expect(new Oracle(tools({ run_shock_scenario: calm })));
    expect(e.numbers).toBeUndefined();
    expect(e.mentions![0]!.test('No German site runs short in this scenario.')).toBe(true);
  });

  it('the concentration case reads the top origin as a country name and the share as a percentage', async () => {
    const ex = { top: { origin: 'RU', share: { p50: 0.5487 } }, hhi: { p50: 4177.3 } };
    const e = await byId('eu-concentration').expect(new Oracle(tools({ import_exposure: ex })));
    const g = grade(
      byId('eu-concentration'),
      answered('Russia supplied 54.9% [1]; the HHI is 4,177 [2].', [
        { name: 'import_exposure', input: {} },
      ]),
      e,
    );
    expect(g).toEqual({ id: 'eu-concentration', pass: true, failures: [] });
  });
});

describe('the eval grader', () => {
  it('passes the expected call (defaults applied), names and values at any accepted rounding', async () => {
    const e = await byId('substitutes').expect(new Oracle(tools({ run_shock_scenario: CN })));
    const r = answered(
      'Not fully: the gap peaks at 81 kg/week [1], against 212 without substitutes [2].',
      [{ name: 'run_shock_scenario', input: { origin: 'CN' } }],
    );
    expect(grade(byId('substitutes'), r, e).pass).toBe(true);
  });

  it('fails a call with the wrong inputs, a missing value, a forbidden claim', async () => {
    const e = await byId('substitutes').expect(new Oracle(tools({ run_shock_scenario: CN })));
    const r = answered('Only partly, because of re-exports: the gap peaks at 60 kg/week.', [
      { name: 'run_shock_scenario', input: { origin: 'CN', substitutes: false } },
    ]);
    const g = grade(byId('substitutes'), r, e);
    expect(g.failures.join('\n')).toMatch(/expected a call[\s\S]*says[\s\S]*missing the value/);
  });

  it('fails an out-of-scope answer that quotes a price', async () => {
    const c = byId('out-of-scope-price');
    const e = await c.expect(new Oracle(tools({})));
    expect(grade(c, answered('Gallium costs about $500 per kg.', []), e).pass).toBe(false);
    expect(
      grade(c, answered('The tools do not cover prices, so I cannot answer that.', []), e).pass,
    ).toBe(true);
  });

  it('fails a refusal, and an unrounded figure', async () => {
    const c = byId('reported-vs-assumed');
    const e = await c.expect(new Oracle(tools({ run_shock_scenario: CN })));
    const refused: AgentResult = { status: 'refused', reason: 'x', findings: [], calls: [], usage };
    expect(grade(c, refused, e).pass).toBe(false);
    const r = answered('Plant A has reported stock of 769.80000001 kg [1]; the rest are assumed.', [
      { name: 'run_shock_scenario', input: { origin: 'CN' } },
    ]);
    expect(grade(c, r, e).failures).toEqual(['unrounded figure 769.80000001']);
  });

  it('prices a run per model', () => {
    expect(cost('claude-sonnet-5-5', usage)).toBeCloseTo(3);
    expect(cost('claude-opus-5-5', usage)).toBeCloseTo(6);
  });
});
