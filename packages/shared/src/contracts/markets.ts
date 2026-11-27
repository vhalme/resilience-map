import { z } from 'zod';
import { QuantitySchema } from '../quantity.ts';

/**
 * Market contracts, shared by the API (which serves them) and the web app (which validates
 * what it receives). Every number is a Quantity; the API's architecture test enforces it.
 */

export const ErrorResponse = z.object({ error: z.string() });

export const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month as YYYY-MM');

export const MarketParams = z.object({
  /** ISO alpha-2 country code of an EU member state, or EU for the Union as a whole */
  market: z.string().regex(/^([A-Z]{2}|EU)$/),
  material: z.enum(['gallium']),
});

export const Measure = z.enum(['volume', 'value']).default('volume');
const AsOf = z.iso.datetime({ offset: true }).optional();

export const ImportsQuery = z.object({ month: Month, measure: Measure, asOf: AsOf });

export const OriginImport = z.object({
  origin: z.string(),
  value: QuantitySchema,
  share: QuantitySchema,
});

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
      /** false when the month hasn't been loaded: no data, which is not the same as zero */
      covered: z.boolean(),
      /** null when nothing was imported that month, or when it isn't covered */
      total: QuantitySchema.nullable(),
      byOrigin: z.array(OriginImport),
    }),
  ),
});

export type ImportsResponseBody = z.infer<typeof ImportsResponse>;
export type ImportsSeriesResponseBody = z.infer<typeof ImportsSeriesResponse>;
