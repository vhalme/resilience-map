import { writeFileSync } from 'node:fs';
import { ask } from '../agent/agent.ts';
import { liveWiring } from '../agent/live.ts';
import { recorder } from '../agent/recording.ts';

/**
 * Ask the analyst agent one question against the running stack:
 *   pnpm --filter @resmap/mcp ask "If China stops gallium exports, ..." [--record file.json]
 */
const args = process.argv.slice(2);
const at = args.indexOf('--record');
const file = at >= 0 ? args.splice(at, 2)[1] : undefined;
const question = args.join(' ');
if (!question) throw new Error('usage: ask "<question>" [--record file.json]');

const live = await liveWiring();
const rec = recorder(question, live.create, live.tools);
const result = await ask({ question, create: rec.create, tools: rec.tools });
await live.tools.close();

if (result.status === 'answered') {
  console.log(result.answer.text);
  console.log('\nSources:');
  for (const c of result.answer.claims) {
    const call = result.calls.find((x) => x.id === c.tool_call_id);
    console.log(`[${c.id}] ${call?.name} ${JSON.stringify(call?.input)} -> ${c.path}`);
  }
} else {
  console.log(`Refused: ${result.reason}`);
  for (const f of result.findings) console.log(`  - ${f.detail}`);
}
const u = result.usage;
console.error(
  `\n${rec.recording.model}: ${u.requests} requests, ${u.input} in (+${u.cacheRead} cached, ${u.cacheWrite} written), ${u.output} out${result.status === 'answered' && result.retried ? ', retried once' : ''}`,
);
if (file) writeFileSync(file, JSON.stringify(rec.recording, null, 2));
