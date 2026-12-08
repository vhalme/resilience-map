import { z } from 'zod';
import { plainNumber, QuantitySchema } from '../quantity.ts';

/**
 * Scenario contracts (SPEC C2). Every assumption is stored with the run; every result is a
 * Quantity: basis `inferred` (model output), range from the low/high stock runs (bounds,
 * not quantiles), synthetic wherever a synthetic site feeds it.
 */

export const ScenarioRequest = z.object({
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .default('DE'),
  material: z.enum(['gallium']).default('gallium'),
  shock: z.object({
    /** origin country whose exports stop or shrink */
    origin: z.string().regex(/^[A-Z]{2}$/),
    /** share that still arrives: 0 = stopped */
    remaining: plainNumber('share of supply that still arrives, an assumption').min(0).max(1),
    fromWeek: plainNumber('week the shock starts').int().min(0).default(0),
    /** null: lasts to the horizon */
    weeks: plainNumber('shock duration in weeks').int().min(1).nullable().default(null),
  }),
  rule: z.enum(['pro_rata', 'priority']).default('pro_rata'),
  /**
   * adjust: a member state's supply is affected by the share of its own imports that came
   * from the origin (one step); direct_only: only direct imports from the origin
   */
  reexports: z.enum(['adjust', 'direct_only']).default('adjust'),
  /** add substitute supply from spare and idle capacity elsewhere (C3) */
  substitutes: z.boolean().default(true),
  /** weeks before a sector may use gallium from a new source, by sector id + "unattributed" */
  qualificationWeeks: z
    .record(z.string(), plainNumber('qualification delay in weeks, an assumption').min(0).max(104))
    .default({}),
  horizon: plainNumber('weeks to simulate').int().min(1).max(104).default(26),
  /** stock cover in weeks of demand, by sector id, plus "unattributed" */
  stockWeeks: z
    .record(z.string(), plainNumber('stock cover in weeks, an assumption').min(0).max(104))
    .default({}),
  asOf: z.iso.datetime({ offset: true }).optional(),
});

const Week = plainNumber('week index from the scenario start');

/**
 * Where a site's stock at week 0 comes from (SPEC C2a): a company's consented reading under
 * rule `stock/site@1`, or the weeks-of-cover assumption. `stock`'s p10 / p90 are what the
 * low and high runs start with.
 */
const InitialStock = z.object({
  kind: z.enum(['reported', 'assumed']),
  stock: QuantitySchema,
  rule: z.string(),
  /** the reading behind it, or the one too old to use; null when the site has none */
  reading: z
    .object({
      observationId: z.string(),
      asOf: z.iso.date(),
      ageWeeks: plainNumber('age of the reading at the run date, in weeks'),
      consentRef: z.string().nullable(),
      used: z.boolean(),
    })
    .nullable(),
  /** why a reading was not used */
  note: z.string().nullable(),
});

const SiteResult = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['site', 'unattributed']),
  market: z.string(),
  sector: z.string().nullable(),
  priority: z.boolean(),
  synthetic: z.boolean(),
  demand: QuantitySchema,
  /** first week short; null when no run ever runs short within the horizon */
  timeToSurvive: QuantitySchema.nullable(),
  /**
   * first week no longer short after that; null if never short. A value equal to the
   * horizon means "not recovered within the horizon".
   */
  timeToRecover: QuantitySchema.nullable(),
  /** first week this buyer may use substitute supply */
  qualifiedFromWeek: plainNumber('qualification: first week a new source is usable'),
  /** absent in runs saved before scenario-engine@2 */
  initialStock: InitialStock.optional(),
  weeks: z.array(
    z.object({
      week: Week,
      received: QuantitySchema,
      used: QuantitySchema,
      short: QuantitySchema,
      stock: QuantitySchema,
    }),
  ),
});

export const ScenarioResponse = z.object({
  id: z.string(),
  asOf: z.string(),
  engineVersion: z.string(),
  start: z.iso.date(),
  /** months whose mean is the weekly baseline */
  baselineMonths: z.array(z.string()),
  assumptions: z.object({
    country: z.string(),
    material: z.string(),
    shock: z.object({
      origin: z.string(),
      remaining: plainNumber('share that still arrives'),
      fromWeek: Week,
      weeks: plainNumber('shock duration in weeks').nullable(),
    }),
    rule: z.enum(['pro_rata', 'priority']),
    horizon: plainNumber('weeks simulated'),
    stockWeeks: z.record(z.string(), plainNumber('stock cover in weeks')),
    reexports: z.enum(['adjust', 'direct_only']),
    substitutes: z.boolean(),
    qualificationWeeks: z.record(z.string(), plainNumber('qualification delay in weeks')),
  }),
  inflows: z.array(
    z.object({
      id: z.string(),
      origin: z.string(),
      market: z.string(),
      weekly: QuantitySchema,
      shocked: z.boolean(),
      /** share of this inflow traced to the shocked origin */
      originShare: QuantitySchema,
      shareMethod: z.enum(['direct', 'traced', 'fallback', 'none']),
    }),
  ),
  markets: z.array(
    z.object({
      id: z.string(),
      material: z.string(),
      weeks: z.array(
        z.object({
          week: Week,
          supply: QuantitySchema,
          demand: QuantitySchema,
          substituteUsed: QuantitySchema,
        }),
      ),
    }),
  ),
  sites: z.array(SiteResult),
  substitutes: z.array(
    z.object({
      id: z.string(),
      countries: z.array(z.string()),
      /** capacity minus production, per year (USGS) */
      spareYearly: QuantitySchema,
      /** the focus country's share of it */
      share: QuantitySchema,
      shareMethod: z.enum(['existing_customers', 'demand_share']),
      startWeek: plainNumber('first week supply can arrive, an assumption'),
      rampWeeks: plainNumber('weeks to reach full spare output, an assumption'),
      idle: z.boolean(),
      weeks: z.array(z.object({ week: Week, available: QuantitySchema })),
    }),
  ),
  /** shortfall summed over the users of each material: the gap curve */
  gaps: z.array(
    z.object({
      material: z.string(),
      weeks: z.array(z.object({ week: Week, short: QuantitySchema })),
      /** the same gap with substitutes switched off, for comparison */
      weeksWithout: z.array(z.object({ week: Week, short: QuantitySchema })),
    }),
  ),
});

export const ScenarioParams = z.object({ id: z.uuid() });

export type ScenarioRequestBody = z.infer<typeof ScenarioRequest>;
export type ScenarioResponseBody = z.infer<typeof ScenarioResponse>;
