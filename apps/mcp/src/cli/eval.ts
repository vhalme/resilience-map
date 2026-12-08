import { mkdirSync, writeFileSync } from 'node:fs';
import { ask, MODEL, type AgentResult } from '../agent/agent.ts';
import { liveWiring } from '../agent/live.ts';
import { CASES, Oracle, PASS_SHARE } from '../eval/cases.ts';
import { cost, grade, type Grade } from '../eval/grade.ts';

/**
 * The live agent eval against the running stack (ADR 0024 decision 5):
 *   pnpm --filter @resmap/mcp eval [--model claude-opus-5-5] [--only id,id] [--budget 2]
 * Stops before a case once the spend reaches the budget (USD). Writes eval/results/.
 * Exits non-zero below the pass mark.
 */
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const model = arg('model') ?? MODEL;
const only = arg('only')?.split(',');
const budget = Number(arg('budget') ?? 2);
const cases = CASES.filter((c) => !only || only.includes(c.id));

const live = await liveWiring();
// The facts, from the tools themselves before any model runs (no cost)
const oracle = new Oracle(live.tools);
const expected = new Map(
  await Promise.all(cases.map(async (c) => [c.id, await c.expect(oracle)] as const)),
);
let spent = 0;
const rows: (Grade & {
  usd: number;
  requests: number;
  retried: boolean;
  text: string;
  calls: unknown;
})[] = [];
const queue = [...cases];
async function worker() {
  for (let c = queue.shift(); c; c = queue.shift()) {
    if (spent >= budget) {
      rows.push({
        id: c.id,
        pass: false,
        failures: ['not run: budget reached'],
        usd: 0,
        requests: 0,
        retried: false,
        text: '',
        calls: [],
      });
      continue;
    }
    const r: AgentResult = await ask({
      question: c.question,
      create: live.create,
      tools: live.tools,
      model,
    }).catch((e: unknown) => ({
      status: 'refused' as const,
      reason: String(e),
      findings: [],
      calls: [],
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, requests: 0 },
    }));
    const usd = cost(model, r.usage);
    spent += usd;
    const g = grade(c, r, expected.get(c.id)!);
    rows.push({
      ...g,
      usd,
      requests: r.usage.requests,
      retried: r.status === 'answered' && r.retried,
      text:
        r.status === 'answered'
          ? r.answer.text
          : `REFUSED: ${r.reason} ${r.findings.map((f) => f.detail).join('; ')}\n---\n${r.rejected?.text ?? ''}`,
      calls: r.calls.map((x) => ({ tool: x.name, input: x.input })),
    });
    console.log(
      `${g.pass ? 'PASS' : 'FAIL'} ${c.id} ($${usd.toFixed(3)}, ${r.usage.requests} requests)${g.failures.map((f) => `\n     - ${f}`).join('')}`,
    );
  }
}
await Promise.all([worker(), worker(), worker()]);
await live.tools.close();

rows.sort((a, b) => cases.findIndex((c) => c.id === a.id) - cases.findIndex((c) => c.id === b.id));
const passed = rows.filter((r) => r.pass).length;
const ok = passed >= Math.ceil(cases.length * PASS_SHARE);
const summary = {
  model,
  at: new Date().toISOString(),
  passed,
  cases: cases.length,
  passMark: PASS_SHARE,
  ok,
  usd: Number(spent.toFixed(4)),
  rows,
};
mkdirSync(new URL('../../eval/results/', import.meta.url), { recursive: true });
writeFileSync(
  // A partial run (--only) never replaces the record of a full one
  new URL(`../../eval/results/agent-${model}${only ? '-partial' : ''}.json`, import.meta.url),
  JSON.stringify(summary, null, 2) + '\n',
);
console.log(
  `\n${model}: ${passed}/${cases.length} passed (mark ${PASS_SHARE * 100}%), $${spent.toFixed(3)}`,
);
process.exitCode = ok ? 0 : 1;
