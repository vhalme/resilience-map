import { describe, expect, it } from 'vitest';
import { checkCitations, numbersIn, type Answer } from '../src/agent/citations.ts';

// ADR 0024 decision 4: every number in an answer comes from the tool result it cites.

const q = (p10: number, p50: number, p90: number) => ({ p10, p50, p90, unit: 'weeks' });
const outputs = new Map<string, unknown>([
  [
    'toolu_ex',
    {
      month: '2026-09',
      total: q(1048, 1048, 1048),
      top: { origin: 'RU', share: q(0.549, 0.549, 0.549) },
      hhi: q(4177.3, 4177.3, 4177.3),
    },
  ],
  [
    'toolu_run',
    {
      sites: [{ name: 'Demo Wafer Works, plant A', time_to_survive: q(10, 13, 15) }],
      gaps: [{ peak_week: 13, peak_short: q(70, 81, 95) }],
    },
  ],
]);
const QUESTION =
  'If China stops gallium exports for 26 weeks, which German plants run short first?';
const check = (a: Answer) => checkCitations(a, outputs, QUESTION);

describe('the citation check', () => {
  it('passes an answer whose every number is cited and matches', () => {
    expect(
      check({
        text: 'Plant A runs short in week 13 (range 10 to 15) [1]. The gap peaks at 81 kg/week [2] in week 13 [3]. In September 2026 Russia supplied 54.9% [4] of 1,048 kg [5].',
        claims: [
          { id: 1, tool_call_id: 'toolu_run', path: 'sites[0].time_to_survive' },
          { id: 2, tool_call_id: 'toolu_run', path: 'gaps[0].peak_short' },
          { id: 3, tool_call_id: 'toolu_run', path: 'gaps[0].peak_week' },
          { id: 4, tool_call_id: 'toolu_ex', path: 'top.share' },
          { id: 5, tool_call_id: 'toolu_ex', path: 'total' },
        ],
      }),
    ).toEqual([]);
  });

  it('finds a number the agent wrote without a citation', () => {
    const f = check({
      text: 'Plant A runs short in week 13 [1]. About 40 sites are affected.',
      claims: [{ id: 1, tool_call_id: 'toolu_run', path: 'sites[0].time_to_survive' }],
    });
    expect(f).toEqual([
      { kind: 'uncited_number', detail: expect.stringContaining('"40"') as unknown },
    ]);
  });

  it('finds an invented number behind a real citation', () => {
    const f = check({
      text: 'Plant A runs short in week 12 [1].',
      claims: [{ id: 1, tool_call_id: 'toolu_run', path: 'sites[0].time_to_survive' }],
    });
    expect(f.map((x) => x.kind)).toEqual(['value_mismatch']);
  });

  it('finds arithmetic the tools did not do', () => {
    // 212 - 81 is not in any result: derived numbers cannot be cited
    const f = check({
      text: 'Substitutes cut the gap by 131 kg/week [1].',
      claims: [{ id: 1, tool_call_id: 'toolu_run', path: 'gaps[0].peak_short' }],
    });
    expect(f.map((x) => x.kind)).toEqual(['value_mismatch']);
  });

  it('finds citations of calls that never happened, paths that hold nothing, markers without claims', () => {
    const f = check({
      text: 'Week 13 [1], week 13 [2], week 13 [3].',
      claims: [
        { id: 1, tool_call_id: 'toolu_made_up', path: 'x' },
        { id: 2, tool_call_id: 'toolu_run', path: 'sites[5].time_to_survive' },
      ],
    });
    expect(f.map((x) => x.kind).sort()).toEqual(
      ['bad_path', 'unknown_call', 'unknown_claim', 'uncited_number'].sort(),
    );
  });

  it('lets numbers from the question and years stand uncited, reads shares as percentages', () => {
    expect(
      check({
        text: 'Over the 26 weeks you asked about, in 2026, Russia held 55% [1].',
        claims: [{ id: 1, tool_call_id: 'toolu_ex', path: 'top.share' }],
      }),
    ).toEqual([]);
  });

  it('reads numbers as written: thousands separators, decimals, ISO dates left out', () => {
    expect(
      numbersIn('1,048 kg, 54.9%, data as of 2026-12-08, run [3]').map((n) => n.value),
    ).toEqual([1048, 54.9]);
  });

  it('reads the numbers of a Markdown ordered list as structure, not data', () => {
    expect(numbersIn('1. Plant A: 13 weeks [1]\n2) Plant B\n  3. x').map((n) => n.value)).toEqual([
      13,
    ]);
  });

  it('accepts a number the API sends as a decimal string', () => {
    // Seen in the live eval: a request's aggregate count is "3"
    const out = new Map<string, unknown>([['toolu_req', { aggregate: { count: '3' } }]]);
    const a = {
      text: '3 [1] organisations answered.',
      claims: [{ id: 1, tool_call_id: 'toolu_req', path: 'aggregate.count' }],
    };
    expect(checkCitations(a, out, 'How many answered?')).toEqual([]);
  });

  it('finds a marker standing where its number should be', () => {
    // Seen in the first live run: "a central shortfall of [22] kg/week"
    const f = check({
      text: 'Plant A runs short in week 13 [1]. The amplifier segment shows a shortfall of [2] kg/week.',
      claims: [
        { id: 1, tool_call_id: 'toolu_run', path: 'sites[0].time_to_survive' },
        { id: 2, tool_call_id: 'toolu_run', path: 'gaps[0].peak_short' },
      ],
    });
    expect(f.map((x) => x.kind)).toEqual(['marker_without_number']);
  });
});
