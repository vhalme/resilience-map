import { QuantitySchema, type ScenarioResponseBody } from '@resmap/shared';
import type { DataRequestResponse as RequestSchema } from '@resmap/shared';

import { z } from 'zod';

/**
 * What the tools return (SPEC C7): every number stays a Quantity with its provenance
 * (range, confidence, basis, synthetic, source, period, received date), so the agent can
 * cite it. A scenario run is summarised: its week-by-week arrays are left out, its
 * headline figures (who runs short when, the gap's peak, substitutes) are kept.
 */

const Q = QuantitySchema;

export const ExposureSummary = z.object({
  market: z.string(),
  material: z.string(),
  month: z.string(),
  total: Q,
  top: z.object({ origin: z.string(), share: Q }),
  hhi: Q,
  by_origin: z.array(z.object({ origin: z.string(), value: Q, share: Q })),
});

const Site = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['site', 'unattributed']),
  sector: z.string().nullable(),
  synthetic: z.boolean(),
  demand: Q,
  time_to_survive: Q.nullable(),
  time_to_recover: Q.nullable(),
  initial_stock: z
    .object({ kind: z.enum(['reported', 'assumed']), stock: Q, note: z.string().nullable() })
    .nullable(),
});

export const ScenarioSummary = z.object({
  run_id: z.string(),
  as_of: z.string(),
  engine: z.string(),
  assumptions: z.object({
    country: z.string(),
    origin: z.string(),
    remaining_share: z.number(),
    rule: z.string(),
    horizon_weeks: z.number(),
    substitutes: z.boolean(),
    reexports: z.string(),
    /** the months whose mean is the no-shock baseline (ADR 0010), first and last */
    baseline_months: z.array(z.string()),
  }),
  note: z.string(),
  inflows: z.array(
    z.object({ origin: z.string(), weekly: Q, shocked: z.boolean(), origin_share: Q }),
  ),
  sites: z.array(Site),
  gaps: z.array(
    z.object({
      material: z.string(),
      /** the week the gap is largest; null when there is no shortfall at all */
      peak_week: z.number().nullable(),
      peak_short: Q,
      short_at_horizon: Q,
      peak_short_without_substitutes: Q,
    }),
  ),
  substitutes: z.array(
    z.object({
      countries: z.array(z.string()),
      idle: z.boolean(),
      start_week: z.number(),
      spare_yearly: Q,
      share_for_country: Q,
    }),
  ),
});

export const RequestSummary = z.object({
  request_id: z.string(),
  question: z.string(),
  unit: z.string(),
  target_group: z.string(),
  deadline: z.string(),
  invited: z.string(),
  aggregate: z
    .object({
      status: z.string(),
      value: Q.nullable(),
      count: z.string().nullable(),
      reason: z.string().nullable(),
    })
    .nullable(),
});

export const RequestsSummary = z.object({ requests: z.array(RequestSummary) });

type Scenario = ScenarioResponseBody;

export function summariseScenario(s: Scenario): z.infer<typeof ScenarioSummary> {
  const peak = <T extends { week: number; short: { p50: number } }>(weeks: T[]) =>
    weeks.reduce((a, b) => (b.short.p50 > a.short.p50 ? b : a), weeks[0]!);
  return {
    run_id: s.id,
    as_of: s.asOf,
    engine: s.engineVersion,
    assumptions: {
      country: s.assumptions.country,
      origin: s.assumptions.shock.origin,
      remaining_share: s.assumptions.shock.remaining,
      rule: s.assumptions.rule,
      horizon_weeks: s.assumptions.horizon,
      substitutes: s.assumptions.substitutes,
      reexports: s.assumptions.reexports,
      baseline_months: s.baselineMonths,
    },
    note: 'Inflows are weekly averages over the baseline months, so one month of import_exposure can differ a lot from them: monthly trade is lumpy, and a single large shipment raises the average. Ranges are bounds from low- and high-stock runs, not true P10-P90. A time_to_survive whose p50 equals the horizon means the central run never runs short.',
    inflows: s.inflows.map((f) => ({
      origin: f.origin,
      weekly: f.weekly,
      shocked: f.shocked,
      origin_share: f.originShare,
    })),
    sites: s.sites.map((x) => ({
      id: x.id,
      name: x.name,
      kind: x.kind,
      sector: x.sector,
      synthetic: x.synthetic,
      demand: x.demand,
      time_to_survive: x.timeToSurvive,
      time_to_recover: x.timeToRecover,
      initial_stock: x.initialStock
        ? { kind: x.initialStock.kind, stock: x.initialStock.stock, note: x.initialStock.note }
        : null,
    })),
    gaps: s.gaps.map((g) => {
      const p = peak(g.weeks);
      return {
        material: g.material,
        peak_week: p.short.p50 > 0 ? p.week : null,
        peak_short: p.short,
        short_at_horizon: g.weeks.at(-1)!.short,
        peak_short_without_substitutes: peak(g.weeksWithout).short,
      };
    }),
    substitutes: s.substitutes.map((x) => ({
      countries: x.countries,
      idle: x.idle,
      start_week: x.startWeek,
      spare_yearly: x.spareYearly,
      share_for_country: x.share,
    })),
  };
}

export function summariseRequest(r: z.infer<typeof RequestSchema>): z.infer<typeof RequestSummary> {
  return {
    request_id: r.request.request_id,
    question: r.request.question,
    unit: r.request.unit,
    target_group: r.request.target_group,
    deadline: r.request.deadline,
    invited: r.invited,
    aggregate: r.aggregate
      ? {
          status: r.aggregate.status,
          value: r.aggregate.value,
          count: r.aggregate.count,
          reason: r.aggregate.reason,
        }
      : null,
  };
}
