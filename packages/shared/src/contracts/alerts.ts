import { z } from 'zod';
import { QuantitySchema } from '../quantity.ts';

/**
 * SPEC C6: supply events read from news, each checked by code against its item. Figures
 * appear only as Quantities, and only when the item states them; numbers outside a
 * Quantity travel as decimal strings (as counts do elsewhere).
 */
export const AlertType = z.enum([
  'export_restriction',
  'export_restriction_lifted',
  'production_outage',
  'capacity_change',
  'other',
]);

export const AlertBody = z.object({
  id: z.string(),
  type: AlertType,
  country: z.string().regex(/^[A-Z]{2}$/),
  product: z.string(),
  /** The date the item gives; null when it gives none and the publication date stands in */
  effectiveFrom: z.iso.date().nullable(),
  /** A share still allowed or a capacity, only when the item states one */
  stated: z.object({ share: QuantitySchema.nullable(), capacity: QuantitySchema.nullable() }),
  /** 0-1, set by code from the source's trust; a decimal string */
  confidence: z.string(),
  quote: z.string(),
  synthetic: z.boolean(),
  item: z.object({
    id: z.string(),
    title: z.string(),
    url: z.string().nullable(),
    published: z.iso.date(),
    source: z.object({ id: z.string(), name: z.string(), licence: z.string().nullable() }),
  }),
  extractedBy: z.object({ model: z.string(), promptVersion: z.string(), at: z.iso.datetime() }),
  /**
   * The C2 prefill, for events the scenario engine models (gallium export restrictions):
   * the remaining share as a decimal string, stated by the item or assumed (a full stop).
   */
  scenario: z
    .object({
      origin: z.string(),
      remaining: z.string(),
      remainingFrom: z.enum(['stated', 'assumed']),
    })
    .nullable(),
});
export type AlertBody = z.infer<typeof AlertBody>;

export const AlertsResponse = z.object({ alerts: z.array(AlertBody) });
export type AlertsResponse = z.infer<typeof AlertsResponse>;
