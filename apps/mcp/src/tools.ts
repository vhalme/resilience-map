import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ApiError, type Api } from './api.ts';
import {
  ExposureSummary,
  RequestsSummary,
  ScenarioSummary,
  summariseRequest,
  summariseScenario,
} from './summary.ts';

/**
 * The analyst's tools (SPEC C7, ADR 0024 decision 2). Read-only: none reads an owner's
 * answer, none changes data or a request; running a scenario stores an audited run for the
 * analyst's tenant, nothing more. Every number in a result is a Quantity with provenance.
 */

const AsOf = z
  .string()
  .datetime({ offset: true })
  .optional()
  .describe('Use the data as it was known at this moment (ISO 8601). Default: now.');
const Country = z.string().regex(/^[A-Z]{2}$/);

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/** Tool errors come back as a result the model can read, never as a crash */
async function run<T extends Record<string, unknown>>(f: () => Promise<T>) {
  try {
    const structuredContent = await f();
    return {
      structuredContent,
      content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
    };
  } catch (err) {
    const message =
      err instanceof ApiError ? `API ${err.status}: ${err.message}` : (err as Error).message;
    return { isError: true, content: [{ type: 'text' as const, text: message }] };
  }
}

export function registerTools(server: McpServer, api: Api): void {
  server.registerTool(
    'import_exposure',
    {
      title: 'Import exposure',
      description:
        "A market's imports of a material in one month, by origin country, with the top origin's share and the concentration (HHI). Real Eurostat data. Market: an EU member state code (DE, FR, ...) or EU for imports into the Union from outside it.",
      inputSchema: {
        market: z
          .string()
          .regex(/^([A-Z]{2}|EU)$/)
          .default('EU'),
        material: z.enum(['gallium']).default('gallium'),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional()
          .describe('YYYY-MM. Default: the latest month loaded.'),
        as_of: AsOf,
      },
      outputSchema: ExposureSummary.shape,
      annotations: READ_ONLY,
    },
    ({ market, material, month, as_of }) =>
      run(async () => {
        const m = month ?? (await api.latestMonth(market, material, as_of));
        if (!m) throw new Error(`no ${material} imports loaded for ${market}`);
        const r = await api.imports(market, material, m, as_of);
        return {
          market: r.market,
          material: r.material,
          month: r.month,
          total: r.total,
          top: r.top,
          hhi: r.hhi,
          by_origin: [...r.byOrigin].sort((a, b) => b.value.p50 - a.value.p50).slice(0, 8),
        };
      }),
  );

  server.registerTool(
    'run_shock_scenario',
    {
      title: 'Run a supply shock scenario',
      description:
        "Simulates an origin country's exports stopping or shrinking, week by week: which sites in the focus country run short when, how big the gap is, and which substitute supply can close part of it. Stores the run for your organisation (audited) and returns its summary; the run_id reopens it with scenario_result.",
      inputSchema: {
        origin: Country.describe('The country whose exports stop or shrink, e.g. CN'),
        remaining_share: z
          .number()
          .min(0)
          .max(1)
          .default(0)
          .describe('Share of its supply that still arrives: 0 = full stop'),
        country: Country.default('DE').describe('The focus country'),
        rule: z
          .enum(['pro_rata', 'priority'])
          .default('pro_rata')
          .describe(
            'How a short market shares out: everyone loses alike, or priority sectors first',
          ),
        horizon_weeks: z.number().int().min(1).max(104).default(26),
        substitutes: z.boolean().default(true),
        as_of: AsOf,
      },
      outputSchema: ScenarioSummary.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (a) =>
      run(async () =>
        summariseScenario(
          await api.runScenario({
            country: a.country,
            material: 'gallium',
            shock: { origin: a.origin, remaining: a.remaining_share, fromWeek: 0, weeks: null },
            rule: a.rule,
            horizon: a.horizon_weeks,
            substitutes: a.substitutes,
            ...(a.as_of ? { asOf: a.as_of } : {}),
          }),
        ),
      ),
  );

  server.registerTool(
    'scenario_result',
    {
      title: 'A stored scenario run',
      description:
        'Reopens a scenario run your organisation stored, by its run_id: the same summary as when it ran.',
      inputSchema: { run_id: z.string().uuid() },
      outputSchema: ScenarioSummary.shape,
      annotations: READ_ONLY,
    },
    ({ run_id }) => run(async () => summariseScenario(await api.scenario(run_id))),
  );

  server.registerTool(
    'request_aggregate',
    {
      title: "Answers to your organisation's requests",
      description:
        "Your organisation's confidential data requests to companies and their released totals: a total over at least k organisations, or why there is none (suppressed, inconsistent, not yet combined). Never an individual company's answer: those exist nowhere in this system.",
      inputSchema: {
        request_id: z.string().uuid().optional().describe('One request; default: all of yours'),
      },
      outputSchema: RequestsSummary.shape,
      annotations: READ_ONLY,
    },
    ({ request_id }) =>
      run(async () => ({
        requests: request_id
          ? [summariseRequest(await api.request(request_id))]
          : (await api.requests()).requests.map(summariseRequest),
      })),
  );
}
