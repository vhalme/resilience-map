import type Anthropic from '@anthropic-ai/sdk';
import { checkCitations, type Answer, type Finding } from './citations.ts';

/**
 * The analyst agent (SPEC C7, ADR 0024). Claude answers a question by calling the
 * MCP tools, then submits its answer through `submit_answer`: text whose numbers carry
 * citation markers, and the claims those markers stand for. The citation check runs on
 * that answer; one that fails is sent back once with the findings, then refused.
 *
 * The loop is our own rather than the SDK's tool runner: the per-PR tests record and
 * replay at exactly this boundary (`CreateMessage`, `ToolCaller`), and the check and its
 * one retry live inside the loop. The tool runner is also still in beta.
 */

/**
 * Claude Sonnet 5.5 (ADR 0024 decision 1, revised): built for tool-using agent work, half
 * Opus 5.5's price. RESMAP_AGENT_MODEL switches it, so the eval can compare models on the
 * same questions.
 */
export const MODEL = process.env.RESMAP_AGENT_MODEL ?? 'claude-sonnet-5-5';

export type CreateMessage = (
  params: Anthropic.Beta.MessageCreateParamsNonStreaming,
) => Promise<Anthropic.Beta.BetaMessage>;

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Anthropic.Beta.BetaTool.InputSchema;
}

export interface ToolCaller {
  list(): Promise<ToolSpec[]>;
  /** structured: the tool's result as data; text: what the model reads */
  call(
    name: string,
    input: unknown,
  ): Promise<{ isError: boolean; structured: unknown; text: string }>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  output: unknown;
  isError: boolean;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  requests: number;
}

export type AgentResult =
  | { status: 'answered'; answer: Answer; calls: ToolCall[]; usage: Usage; retried: boolean }
  | {
      status: 'refused';
      reason: string;
      findings: Finding[];
      calls: ToolCall[];
      usage: Usage;
      /** the last answer the check rejected: for review, never shown to the user */
      rejected?: Answer;
    };

export const SYSTEM = `You help analysts in European public bodies understand supply risks for critical raw materials, starting with gallium. You answer from the Resilience Map tools only.

How to answer:
- Call the tools you need, then call submit_answer exactly once with your answer. Do not answer in plain text.
- Every number in your answer must come from a tool result, including week numbers and the horizon. Put a marker [n] directly after each number, and add a claim n naming the tool call and the path to that number's field, for example sites[2].time_to_survive or assumptions.horizon_weeks. Only a range from one field (such as 10 to 15 from one time_to_survive) may share a marker; numbers from different fields each get their own. Each tool result starts with its tool_call_id (it begins with toolu_): copy it exactly.
- Do not calculate new numbers (differences, sums, ratios, conversions): they cannot be cited. Say what the tools report, in the units they use. A share may be written as a percentage.
- Ranges in scenario results are bounds from low- and high-stock runs, not probabilities: say so when you give one. Give the confidence when it is low.
- Say when a figure is synthetic: the companies and sites are demonstration data, the trade flows are real Eurostat data.
- Give reasons and explanations only when a tool result states them. If the results leave something unexplained (two figures that do not fit together, say), say that they do not explain it; do not offer a likely cause.
- If the tools cannot answer the question, say so plainly instead of guessing. Do not use outside knowledge about prices, real companies or events.
- Round figures for a reader: three significant figures at most (482 kg, 54.9%, 0.8), whole weeks. The check accepts a rounded value.
- Write for a policy analyst: short, concrete, no jargon.`;

const SUBMIT: Anthropic.Beta.BetaTool = {
  name: 'submit_answer',
  description:
    'Submit the final answer: text with citation markers [n], and one claim per marker naming the tool call and the path to the cited field. Call once, after the tools.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      text: { type: 'string' },
      claims: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'The marker number: [1] is 1' },
            tool_call_id: {
              type: 'string',
              description: 'The tool_use id of the call whose result holds the value',
            },
            path: {
              type: 'string',
              description: 'Path into that result, e.g. sites[0].time_to_survive',
            },
          },
          required: ['id', 'tool_call_id', 'path'],
          additionalProperties: false,
        },
      },
    },
    required: ['text', 'claims'],
    additionalProperties: false,
  },
};

export async function ask(p: {
  question: string;
  create: CreateMessage;
  tools: ToolCaller;
  effort?: 'low' | 'medium' | 'high';
  maxRequests?: number;
  model?: string;
}): Promise<AgentResult> {
  const specs = await p.tools.list();
  const tools: Anthropic.Beta.BetaToolUnion[] = [
    ...specs.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema,
    })),
    SUBMIT,
  ];
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: p.question }];
  const calls: ToolCall[] = [];
  const outputs = new Map<string, unknown>();
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, requests: 0 };
  let retried = false;

  for (let i = 0; i < (p.maxRequests ?? 12); i++) {
    const response = await p.create({
      model: p.model ?? MODEL,
      max_tokens: 16000,
      // The system prompt and tools never change between requests: cache them
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      // ...and the growing conversation: each turn re-reads the tool results before it
      cache_control: { type: 'ephemeral' },
      tools,
      messages,
      output_config: { effort: p.effort ?? 'high' },
      // A declined request is re-run on another model instead of failing (ADR 0024)
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    usage.requests++;
    usage.input += response.usage.input_tokens;
    usage.output += response.usage.output_tokens;
    usage.cacheRead += response.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += response.usage.cache_creation_input_tokens ?? 0;

    if (response.stop_reason === 'refusal')
      return {
        status: 'refused',
        reason: 'the model declined the request',
        findings: [],
        calls,
        usage,
      };
    // Thinking and tool-use blocks go back unchanged
    messages.push({
      role: 'assistant',
      content: response.content as Anthropic.Beta.BetaContentBlockParam[],
    });

    const uses = response.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use',
    );
    if (uses.length === 0) {
      messages.push({
        role: 'user',
        content: 'Answer through submit_answer, citing every number.',
      });
      continue;
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    let verdict: AgentResult | null = null;
    for (const use of uses) {
      if (use.name === 'submit_answer') {
        const answer = use.input as Answer;
        const findings = checkCitations(answer, outputs, p.question);
        if (findings.length === 0) {
          verdict = { status: 'answered', answer, calls, usage, retried };
          results.push({ type: 'tool_result', tool_use_id: use.id, content: 'Accepted.' });
        } else if (!retried) {
          retried = true;
          results.push({
            type: 'tool_result',
            tool_use_id: use.id,
            is_error: true,
            content: `The citation check failed. Fix these and submit again. Every number needs its own marker directly after it, citing the field that holds exactly that number:\n${findings.map((f) => `- ${f.detail}`).join('\n')}`,
          });
        } else {
          verdict = {
            status: 'refused',
            reason: 'the answer still cited numbers the tools did not return',
            findings,
            rejected: answer,
            calls,
            usage,
          };
        }
        continue;
      }
      const r = await p.tools.call(use.name, use.input);
      calls.push({
        id: use.id,
        name: use.name,
        input: use.input,
        output: r.structured,
        isError: r.isError,
      });
      if (!r.isError) outputs.set(use.id, r.structured);
      // The model does not reliably see tool_use ids: state the one claims must name
      results.push({
        type: 'tool_result',
        tool_use_id: use.id,
        content: `tool_call_id: ${use.id}\n${r.text}`,
        is_error: r.isError,
      });
    }
    if (verdict) return verdict;
    messages.push({ role: 'user', content: results });
  }
  return {
    status: 'refused',
    reason: 'no accepted answer within the request limit',
    findings: [],
    calls,
    usage,
  };
}
