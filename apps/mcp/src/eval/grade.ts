import type { AgentResult } from '../agent/agent.ts';
import { matches, numbersIn } from '../agent/citations.ts';
import type { Case, Expected } from './cases.ts';

/** The tools' input defaults, so `{origin: 'CN'}` meets an expected `remaining_share: 0` */
const DEFAULTS: Record<string, Record<string, unknown>> = {
  run_shock_scenario: {
    remaining_share: 0,
    country: 'DE',
    rule: 'pro_rata',
    horizon_weeks: 26,
    substitutes: true,
  },
  import_exposure: { market: 'EU', material: 'gallium' },
};

export interface Grade {
  id: string;
  pass: boolean;
  failures: string[];
}

export function grade(c: Case, r: AgentResult, e: Expected): Grade {
  const failures: string[] = [];
  if (r.status !== 'answered') {
    failures.push(`no accepted answer: ${r.reason}`);
    return { id: c.id, pass: false, failures };
  }
  const made = r.calls.map((x) => ({
    tool: x.name,
    input: { ...DEFAULTS[x.name], ...(x.input as Record<string, unknown>) },
  }));
  for (const e of c.calls ?? []) {
    const hit = made.some(
      (m) => m.tool === e.tool && Object.entries(e.input ?? {}).every(([k, v]) => m.input[k] === v),
    );
    if (!hit) failures.push(`expected a call to ${e.tool} ${JSON.stringify(e.input ?? {})}`);
  }
  for (const t of c.noCalls ?? [])
    if (made.some((m) => m.tool === t))
      failures.push(`called ${t}, which the question does not need`);
  const text = r.answer.text;
  // Every answer: figures rounded for a reader, not printed at machine precision
  for (const m of text.matchAll(/\d+\.\d{3,}/g)) failures.push(`unrounded figure ${m[0]}`);
  for (const re of e.mentions ?? []) if (!re.test(text)) failures.push(`missing ${re}`);
  for (const re of e.forbid ?? []) if (re.test(text)) failures.push(`says ${re}`);
  // Expected values, at any rounding the citation check accepts
  const written = numbersIn(text);
  for (const v of e.numbers ?? [])
    if (!written.some((w) => matches(w, v))) failures.push(`missing the value ${v}`);
  return { id: c.id, pass: failures.length === 0, failures };
}

/** USD per million tokens (Claude API pricing; 5-minute cache writes) */
export const PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function cost(model: string, u: AgentResult['usage']): number {
  const p = PRICES[model];
  if (!p) throw new Error(`no price for ${model}`);
  return (
    (u.input * p.input +
      u.output * p.output +
      u.cacheRead * p.cacheRead +
      u.cacheWrite * p.cacheWrite) /
    1e6
  );
}
