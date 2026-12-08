import { readFileSync } from 'node:fs';
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { ask, type CreateMessage, type ToolCaller } from '../src/agent/agent.ts';
import { checkCitations } from '../src/agent/citations.ts';
import { replayer, type Recording } from '../src/agent/recording.ts';

// ADR 0024 decision 5, the deterministic tier: free, on every PR. A recorded live run is
// replayed through the real loop and the real citation check; a scripted model walks the
// retry and refusal paths.

const recording = JSON.parse(
  readFileSync(new URL('./recordings/china-stop.json', import.meta.url), 'utf8'),
) as Recording;

describe('a recorded live run, replayed', () => {
  it('reaches the same accepted answer, every number cited', async () => {
    const r = replayer(recording);
    const result = await ask({ question: recording.question, create: r.create, tools: r.tools });
    expect(result.status).toBe('answered');
    if (result.status !== 'answered') return;
    expect(result.calls.map((c) => c.name)).toContain('run_shock_scenario');
    expect(result.answer.claims.length).toBeGreaterThan(5);
    const outputs = new Map(result.calls.map((c) => [c.id, c.output]));
    expect(checkCitations(result.answer, outputs, recording.question)).toEqual([]);
  });

  it('the same answer with one number changed is caught', async () => {
    const r = replayer(recording);
    const result = await ask({ question: recording.question, create: r.create, tools: r.tools });
    if (result.status !== 'answered') throw new Error('expected an answer');
    const outputs = new Map(result.calls.map((c) => [c.id, c.output]));
    const tampered = { ...result.answer, text: result.answer.text.replace(/80\.8/, '60.8') };
    expect(tampered.text).not.toBe(result.answer.text);
    expect(checkCitations(tampered, outputs, recording.question).map((f) => f.kind)).toContain(
      'value_mismatch',
    );
  });
});

// ---- A scripted model -----------------------------------------------------------------

const toolUse = (id: string, name: string, input: unknown): Anthropic.Beta.BetaToolUseBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
  caller: { type: 'direct' },
});

function scripted(turns: Anthropic.Beta.BetaContentBlock[][]) {
  const seen: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const create: CreateMessage = (params) => {
    seen.push(structuredClone(params));
    const content = turns[seen.length - 1];
    if (!content) throw new Error('the model was asked more often than scripted');
    return Promise.resolve({
      id: `msg_${seen.length}`,
      type: 'message',
      role: 'assistant',
      model: params.model,
      content,
      stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: 100,
        output_tokens: 10,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    } as unknown as Anthropic.Beta.BetaMessage);
  };
  return { create, seen };
}

const tools: ToolCaller = {
  list: () =>
    Promise.resolve([
      { name: 'scenario_result', description: 'x', input_schema: { type: 'object' } },
    ]),
  call: () =>
    Promise.resolve({
      isError: false,
      structured: { sites: [{ time_to_survive: { p10: 10, p50: 13, p90: 15 } }] },
      text: '{}',
    }),
};
const QUESTION = 'When does plant A run short?';
const submit = (id: string, text: string) =>
  toolUse(id, 'submit_answer', {
    text,
    claims: [{ id: 1, tool_call_id: 'toolu_a', path: 'sites[0].time_to_survive' }],
  });

describe('the loop, with a scripted model', () => {
  it('sends a failed citation check back once, then accepts the corrected answer', async () => {
    const m = scripted([
      [toolUse('toolu_a', 'scenario_result', { run_id: 'x' })],
      [submit('toolu_s1', 'Plant A runs short in week 12 [1].')],
      [submit('toolu_s2', 'Plant A runs short in week 13 [1].')],
    ]);
    const r = await ask({ question: QUESTION, create: m.create, tools });
    expect(r).toMatchObject({ status: 'answered', retried: true });
    // The model was told why, in the tool result of its first submission
    const feedback = JSON.stringify(m.seen[2]!.messages.at(-1));
    expect(feedback).toContain('holds 10 / 13 / 15');
  });

  it('refuses rather than show an answer that fails twice', async () => {
    const m = scripted([
      [toolUse('toolu_a', 'scenario_result', { run_id: 'x' })],
      [submit('toolu_s1', 'Plant A runs short in week 12 [1].')],
      [submit('toolu_s2', 'Plant A runs short in week 11 [1].')],
    ]);
    const r = await ask({ question: QUESTION, create: m.create, tools });
    expect(r).toMatchObject({
      status: 'refused',
      reason: expect.stringContaining('did not return') as unknown,
    });
  });

  it('tells each tool result which call id to cite', async () => {
    const m = scripted([
      [toolUse('toolu_a', 'scenario_result', { run_id: 'x' })],
      [submit('toolu_s1', 'Plant A runs short in week 13 [1].')],
    ]);
    await ask({ question: QUESTION, create: m.create, tools });
    expect(JSON.stringify(m.seen[1]!.messages.at(-1))).toContain('tool_call_id: toolu_a');
  });
});
