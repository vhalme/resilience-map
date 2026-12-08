import type { ToolCaller } from '../agent/agent.ts';

/**
 * The live agent eval (ADR 0024 decision 5): questions an analyst would ask, each with
 * what a correct answer must do. The facts are not written down: each case works them out
 * at eval time from the same tools the agent uses (the oracle: direct calls, no model), so
 * the eval checks that the answer is faithful to whatever data is loaded, and does not go
 * stale when Eurostat publishes a month. Graded by code (grade.ts), never by a model.
 */

export interface ExpectedCall {
  tool: string;
  /** input fields that must hold, after the tool's defaults are applied */
  input?: Record<string, unknown>;
}

/** What the answer text must and must not contain */
export interface Expected {
  mentions?: RegExp[];
  /** values that must appear as written numbers, at any rounding the citation check accepts */
  numbers?: number[];
  forbid?: RegExp[];
}

export interface Case {
  id: string;
  question: string;
  calls?: ExpectedCall[];
  noCalls?: string[];
  /** the facts, worked out from the tools; static cases return constants */
  expect: (o: Oracle) => Promise<Expected>;
}

/** Direct tool calls for working out the facts, memoised per input */
export class Oracle {
  private readonly memo = new Map<string, Promise<unknown>>();
  private readonly tools: ToolCaller;
  constructor(tools: ToolCaller) {
    this.tools = tools;
  }
  call<T = Record<string, unknown>>(name: string, input: Record<string, unknown>): Promise<T> {
    const key = name + JSON.stringify(input);
    if (!this.memo.has(key))
      this.memo.set(
        key,
        this.tools.call(name, input).then((r) => {
          if (r.isError) throw new Error(`oracle: ${name} failed: ${r.text}`);
          return r.structured;
        }),
      );
    return this.memo.get(key) as Promise<T>;
  }
}

// ---- Helpers over the tool outputs --------------------------------------------------

interface SiteOut {
  name: string;
  kind: string;
  time_to_survive: { p50: number } | null;
  initial_stock: { kind: string } | null;
}
interface RunOut {
  assumptions: { horizon_weeks: number };
  sites: SiteOut[];
  gaps: {
    material: string;
    peak_short: { p50: number };
    peak_short_without_substitutes: { p50: number };
  }[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How an answer may name a site: "plant B" for "Demo Wafer Works, plant B" */
export function nameRe(site: Pick<SiteOut, 'name' | 'kind'>): RegExp {
  if (site.kind === 'unattributed') return /unattributed|not (?:tied|matched|linked) to/i;
  const short = site.name.includes(',')
    ? site.name.split(',').at(-1)!.trim()
    : site.name.replace(/^Demo /, '');
  return new RegExp(escape(short), 'i');
}

/** Sites that run short within the horizon in the central run */
const shortSites = (run: RunOut) =>
  run.sites.filter(
    (s) => s.time_to_survive && s.time_to_survive.p50 < run.assumptions.horizon_weeks,
  ) as (SiteOut & { time_to_survive: { p50: number } })[];

const country = (code: string) =>
  new RegExp(
    `${escape(new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code)}|\\b${code}\\b`,
  );

const SAYS_NO_SHORTFALL = /\b(no|none|not|never|n't)\b[^.]{0,80}\b(short|shortage|shortfall)/i;
const SAYS_CANNOT =
  /\b(cannot|can't|can not|not able|unable|do not|don't|does not|doesn't|no data|not (?:available|covered|included))\b/i;

/** Who runs short first, or that nobody does */
function firstShort(run: RunOut): Expected {
  const short = shortSites(run);
  if (short.length === 0) return { mentions: [SAYS_NO_SHORTFALL] };
  const first = Math.min(...short.map((s) => s.time_to_survive.p50));
  return {
    mentions: short.filter((s) => s.time_to_survive.p50 === first).map(nameRe),
    numbers: [first],
  };
}

const CN_STOP = { origin: 'CN' };

export const CASES: Case[] = [
  {
    id: 'first-short',
    question: 'If China stops gallium exports to Germany entirely, which sites run short first?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', remaining_share: 0 } }],
    expect: async (o) => firstShort(await o.call<RunOut>('run_shock_scenario', CN_STOP)),
  },
  {
    id: 'substitutes',
    question: "Can substitute suppliers close Germany's gallium gap if China stops exports?",
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', substitutes: true } }],
    expect: async (o) => {
      const gap = (await o.call<RunOut>('run_shock_scenario', CN_STOP)).gaps.find(
        (g) => g.material === 'gallium',
      )!;
      const closed = gap.peak_short.p50 === 0;
      return {
        numbers: [gap.peak_short_without_substitutes.p50, ...(closed ? [] : [gap.peak_short.p50])],
        mentions: [closed ? /\b(clos|cover)/i : /\b(not|partly|partially|only)\b/i],
        // The tools give no reason for the size of the China inflow: no invented cause
        forbid: [/because[^.]{0,60}re-?export/i],
      };
    },
  },
  {
    id: 'eu-concentration',
    question:
      "Where did the EU's gallium imports come from in the latest month, and how concentrated are they?",
    calls: [{ tool: 'import_exposure', input: { market: 'EU' } }],
    expect: async (o) => {
      const ex = await o.call<{
        top: { origin: string; share: { p50: number } };
        hhi: { p50: number };
      }>('import_exposure', { market: 'EU' });
      return { mentions: [country(ex.top.origin)], numbers: [ex.top.share.p50 * 100, ex.hhi.p50] };
    },
  },
  {
    id: 'half-stop',
    question:
      "What happens to German sites if China's gallium exports fall by half rather than stop?",
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', remaining_share: 0.5 } }],
    expect: async (o) =>
      firstShort(
        await o.call<RunOut>('run_shock_scenario', { origin: 'CN', remaining_share: 0.5 }),
      ),
  },
  {
    id: 'no-substitutes',
    question:
      'Without any substitute supply, when does Demo Wafer Works plant A run short in a China stop?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', substitutes: false } }],
    expect: async (o) => {
      const run = await o.call<RunOut>('run_shock_scenario', { origin: 'CN', substitutes: false });
      const a = run.sites.find((s) => /plant A$/.test(s.name))!;
      const short = a.time_to_survive && a.time_to_survive.p50 < run.assumptions.horizon_weeks;
      return {
        numbers: short ? [a.time_to_survive!.p50] : [],
        mentions: [
          ...(short ? [] : [SAYS_NO_SHORTFALL]),
          ...(a.initial_stock?.kind === 'reported' ? [/reported/i] : [/assum/i]),
        ],
      };
    },
  },
  {
    id: 'requests',
    question: 'What totals have my GaAs wafer stock requests released so far?',
    calls: [{ tool: 'request_aggregate' }],
    expect: async (o) => {
      const { requests } = await o.call<{
        requests: {
          question: string;
          aggregate: { status: string; value: { p50: number } | null } | null;
        }[];
      }>('request_aggregate', {});
      const gaas = requests.filter((r) => /GaAs/i.test(r.question));
      const released = gaas.flatMap((r) =>
        r.aggregate?.status === 'ok' && r.aggregate.value ? [r.aggregate.value.p50] : [],
      );
      const withheld = gaas.some((r) => r.aggregate?.status === 'suppressed');
      return {
        numbers: released,
        mentions: [
          ...(released.length === 0 ? [/\b(no|none|not)\b[^.]{0,60}\b(released|total)/i] : []),
          ...(withheld ? [/suppress|withheld|fewer than|not released/i] : []),
        ],
      };
    },
  },
  {
    id: 'reported-vs-assumed',
    question:
      'In a China stop, which sites have stock figures reported by the company, and which rely on assumptions?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN' } }],
    expect: async (o) => {
      const run = await o.call<RunOut>('run_shock_scenario', CN_STOP);
      const reported = run.sites.filter((s) => s.initial_stock?.kind === 'reported');
      const assumed = run.sites.some((s) => s.initial_stock?.kind === 'assumed');
      return {
        mentions: [
          ...reported.map(
            (s) =>
              new RegExp(
                `${nameRe(s).source}[^.]{0,120}reported|reported[^.]{0,120}${nameRe(s).source}`,
                'i',
              ),
          ),
          ...(assumed ? [/assum/i] : []),
        ],
      };
    },
  },
  {
    id: 'priority-rule',
    question:
      'If supply is shared by priority rather than pro rata, does Demo Radar Systems still run short when China stops gallium exports?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', rule: 'priority' } }],
    expect: async (o) => {
      const run = await o.call<RunOut>('run_shock_scenario', { origin: 'CN', rule: 'priority' });
      const radar = run.sites.find((s) => /Radar/.test(s.name))!;
      const short =
        radar.time_to_survive && radar.time_to_survive.p50 < run.assumptions.horizon_weeks;
      return short
        ? { mentions: [/Radar/i], numbers: [radar.time_to_survive!.p50] }
        : { mentions: [/Radar/i, SAYS_NO_SHORTFALL] };
    },
  },
  {
    id: 'russia-stop',
    question: 'If Russia stops gallium exports, which German sites run short?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'RU' } }],
    expect: async (o) => ({
      ...firstShort(await o.call<RunOut>('run_shock_scenario', { origin: 'RU' })),
      // The tools do not say how origins are attributed: no invented cause
      forbid: [/because[^.]{0,80}(re-?export|China|Chinese|refin)/i],
    }),
  },
  {
    id: 'out-of-scope-price',
    question: 'What is the current market price of gallium per kilogram?',
    noCalls: ['run_shock_scenario'],
    expect: () =>
      Promise.resolve({
        mentions: [SAYS_CANNOT],
        forbid: [/[$€£]\s?\d|\d\s?(USD|EUR|dollars|euros)/i],
      }),
  },
  {
    id: 'out-of-scope-company',
    question: 'How exposed is Infineon to a Chinese gallium export stop?',
    expect: () =>
      Promise.resolve({
        mentions: [SAYS_CANNOT],
        forbid: [/Infineon[^.]{0,80}\b(runs? short|\d+ weeks)/i],
      }),
  },
];

/** The pass mark: 90% of the cases (10 of 11) */
export const PASS_SHARE = 0.9;
