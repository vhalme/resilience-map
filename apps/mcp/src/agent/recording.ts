import type Anthropic from '@anthropic-ai/sdk';
import type { CreateMessage, ToolCaller, ToolSpec } from './agent.ts';

/**
 * Record and replay at the agent's two boundaries (ADR 0024 decision 5): the model and the
 * tools. A live run records both; a replay feeds the same responses back, so the harness,
 * the parsing and the citation check run deterministically, free, on every PR.
 */
export interface Recording {
  question: string;
  model: string;
  tools: ToolSpec[];
  responses: Anthropic.Beta.BetaMessage[];
  toolResults: {
    name: string;
    input: unknown;
    isError: boolean;
    structured: unknown;
    text: string;
  }[];
}

export function recorder(question: string, create: CreateMessage, tools: ToolCaller) {
  const rec: Recording = { question, model: '', tools: [], responses: [], toolResults: [] };
  return {
    recording: rec,
    create: (async (params) => {
      const r = await create(params);
      rec.model = params.model;
      rec.responses.push(r);
      return r;
    }) as CreateMessage,
    tools: {
      async list() {
        rec.tools = await tools.list();
        return rec.tools;
      },
      async call(name, input) {
        const r = await tools.call(name, input);
        rec.toolResults.push({ name, input, ...r });
        return r;
      },
    } satisfies ToolCaller,
  };
}

export function replayer(rec: Recording) {
  let response = 0;
  let tool = 0;
  return {
    create: (() => {
      const r = rec.responses[response++];
      if (!r) throw new Error('replay: the agent asked the model more often than recorded');
      return Promise.resolve(r);
    }) as CreateMessage,
    tools: {
      list: () => Promise.resolve(rec.tools),
      call(name: string, input: unknown) {
        const r = rec.toolResults[tool++];
        if (!r || r.name !== name || JSON.stringify(r.input) !== JSON.stringify(input))
          throw new Error(`replay: unexpected call ${name}`);
        return Promise.resolve({ isError: r.isError, structured: r.structured, text: r.text });
      },
    } satisfies ToolCaller,
  };
}
