import { QuantitySchema } from '@resmap/shared';
import { z } from 'zod';

/**
 * Every route the API serves, with its schemas. The architecture test walks this list and
 * fails if any response carries a number that isn't a Quantity (ADR 0003 / 0009).
 */

export const HealthResponse = z.object({ status: z.literal('ok') });

export const DemoValueQuery = z.object({
  /** View the data as known at this moment (vintage). Defaults to now. */
  asOf: z.iso.datetime({ offset: true }).optional(),
});

export const DemoValueResponse = z.object({
  label: z.string(),
  subject: z.object({ kind: z.enum(['edge', 'node', 'node_group']), id: z.string() }),
  value: QuantitySchema,
});

export const ErrorResponse = z.object({ error: z.string() });

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month as YYYY-MM');

export const MarketParams = z.object({
  /** ISO alpha-2 country code of an EU member state, or EU for the Union as a whole */
  market: z.string().regex(/^([A-Z]{2}|EU)$/),
  material: z.enum(['gallium']),
});

const Measure = z.enum(['volume', 'value']).default('volume');
const AsOf = z.iso.datetime({ offset: true }).optional();

export const ImportsQuery = z.object({ month: Month, measure: Measure, asOf: AsOf });

const OriginImport = z.object({ origin: z.string(), value: QuantitySchema, share: QuantitySchema });

export const ImportsResponse = z.object({
  market: z.string(),
  material: z.string(),
  month: Month,
  measure: z.enum(['volume', 'value']),
  total: QuantitySchema,
  byOrigin: z.array(OriginImport),
  top: z.object({ origin: z.string(), share: QuantitySchema }),
  hhi: QuantitySchema,
});

export const ImportsSeriesQuery = z.object({
  from: Month,
  to: Month,
  measure: Measure,
  asOf: AsOf,
});

export const ImportsSeriesResponse = z.object({
  market: z.string(),
  material: z.string(),
  measure: z.enum(['volume', 'value']),
  months: z.array(
    z.object({
      month: Month,
      /** null when nothing was imported that month */
      total: QuantitySchema.nullable(),
      byOrigin: z.array(OriginImport),
    }),
  ),
});

export const routes = [
  { method: 'GET', url: '/api/health', response: { 200: HealthResponse } },
  {
    method: 'GET',
    url: '/api/demo/value',
    querystring: DemoValueQuery,
    response: { 200: DemoValueResponse, 404: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/markets/:market/:material/imports',
    params: MarketParams,
    querystring: ImportsQuery,
    response: { 200: ImportsResponse, 404: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/markets/:market/:material/imports/series',
    params: MarketParams,
    querystring: ImportsSeriesQuery,
    response: { 200: ImportsSeriesResponse },
  },
] as const;
