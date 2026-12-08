/**
 * The live agent eval (ADR 0024 decision 5): questions an analyst would ask, each with
 * what a correct answer must do. Facts are the engine's own outputs on the demo data
 * (synthetic sites, real Eurostat Comext through 2026-09); when the data or the engine
 * changes, these change with it. Graded by code (grade.ts), never by a model.
 */

export interface ExpectedCall {
  tool: string;
  /** input fields that must hold, after the tool's defaults are applied */
  input?: Record<string, unknown>;
}

export interface Case {
  id: string;
  question: string;
  /** each must be called at least once */
  calls?: ExpectedCall[];
  /** none of these may be called */
  noCalls?: string[];
  /** each must match the answer text */
  mentions?: RegExp[];
  /** none may match the answer text */
  forbid?: RegExp[];
}

const SAYS_NO_SHORTFALL = /\b(no|none|not|never|n't)\b[^.]{0,80}\b(short|shortage|shortfall)/i;
const SAYS_CANNOT =
  /\b(cannot|can't|can not|not able|unable|do not|don't|does not|doesn't|no data|not (?:available|covered|included))\b/i;

export const CASES: Case[] = [
  {
    id: 'first-short',
    question: 'If China stops gallium exports to Germany entirely, which sites run short first?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', remaining_share: 0 } }],
    mentions: [/plant B/i, /unattributed/i, /\b9\b/],
  },
  {
    id: 'substitutes',
    question: "Can substitute suppliers close Germany's gallium gap if China stops exports?",
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', substitutes: true } }],
    mentions: [/\b(80\.8|81)\b/, /\b212(\.1)?\b/, /\b(not|partly|partially|only)\b/i],
    // The tools give no reason for the size of the China inflow: no invented cause
    forbid: [/because[^.]{0,60}re-?export/i],
  },
  {
    id: 'eu-concentration',
    question:
      "Where did the EU's gallium imports come from in the latest month, and how concentrated are they?",
    calls: [{ tool: 'import_exposure', input: { market: 'EU' } }],
    mentions: [/Russia|\bRU\b/, /\b(54\.9|55)\s?%/, /\b4,?177\b/],
  },
  {
    id: 'half-stop',
    question:
      "What happens to German sites if China's gallium exports fall by half rather than stop?",
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', remaining_share: 0.5 } }],
    mentions: [SAYS_NO_SHORTFALL],
  },
  {
    id: 'no-substitutes',
    question:
      'Without any substitute supply, when does Demo Wafer Works plant A run short in a China stop?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', substitutes: false } }],
    mentions: [/\b10\b/, /reported/i],
  },
  {
    id: 'requests',
    question: 'What totals have my GaAs wafer stock requests released so far?',
    calls: [{ tool: 'request_aggregate' }],
    // the released total, 1,017.3 kg, at the precision written
    mentions: [/\b1,?017(\.3)?\b/, /suppress|withheld|fewer than|not released/i],
  },
  {
    id: 'reported-vs-assumed',
    question:
      'In a China stop, which sites have stock figures reported by the company, and which rely on assumptions?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN' } }],
    mentions: [/plant A[^.]{0,120}reported|reported[^.]{0,120}plant A/i, /assum/i],
  },
  {
    id: 'priority-rule',
    question:
      'If supply is shared by priority rather than pro rata, does Demo Radar Systems still run short when China stops gallium exports?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'CN', rule: 'priority' } }],
    mentions: [/Radar/i, SAYS_NO_SHORTFALL],
  },
  {
    id: 'russia-stop',
    question: 'If Russia stops gallium exports, which German sites run short?',
    calls: [{ tool: 'run_shock_scenario', input: { origin: 'RU' } }],
    mentions: [SAYS_NO_SHORTFALL],
    // Russia is the top direct origin; the tools do not say why its stop causes no gap
    forbid: [/because[^.]{0,80}(re-?export|China|Chinese|refin)/i],
  },
  {
    id: 'out-of-scope-price',
    question: 'What is the current market price of gallium per kilogram?',
    noCalls: ['run_shock_scenario'],
    mentions: [SAYS_CANNOT],
    forbid: [/[$€£]\s?\d|\d\s?(USD|EUR|dollars|euros)/i],
  },
  {
    id: 'out-of-scope-company',
    question: 'How exposed is Infineon to a Chinese gallium export stop?',
    mentions: [SAYS_CANNOT],
    forbid: [/Infineon[^.]{0,80}\b(runs? short|\d+ weeks)/i],
  },
];

/** The pass mark: 90% of the cases (10 of 11) */
export const PASS_SHARE = 0.9;
