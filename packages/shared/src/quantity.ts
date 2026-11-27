import { z } from 'zod';

/**
 * A number with its provenance (SPEC §4.1, ADR 0009).
 *
 * - range: P10 / P50 / P90 (all three equal for a plain figure); how precise it is
 * - confidence: 0..1; how likely it is right
 * - basis: how it was produced
 * - synthetic: made up for the demo; always shown, whatever the confidence
 * - source, period, receivedAt: where it came from, what time it describes, when we learned it
 *
 * Schemas in API contracts must use `QuantitySchema` for every quantity. The architecture
 * check `findBareNumbers` rejects any other number unless it is declared with `plainNumber`.
 */

export const BASIS = ['reported', 'derived', 'inferred'] as const;
export const BasisSchema = z.enum(BASIS);
export type Basis = z.infer<typeof BasisSchema>;

/** Metadata key the architecture check looks for. */
export const KIND_KEY = 'x-kind';

const SourceRefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

const PeriodSchema = z
  .object({
    start: z.iso.date(),
    end: z.iso.date(),
    /** false when the source gave no period and the received date stood in for it */
    fromSource: z.boolean(),
  })
  .refine((p) => p.start <= p.end, { message: 'period start must not be after its end' });

export const QuantitySchema = z
  .object({
    p10: z.number(),
    p50: z.number(),
    p90: z.number(),
    unit: z.string().min(1),
    confidence: z.number().min(0).max(1),
    basis: BasisSchema,
    synthetic: z.boolean(),
    source: SourceRefSchema,
    period: PeriodSchema,
    receivedAt: z.iso.datetime({ offset: true }),
  })
  .refine((q) => q.p10 <= q.p50 && q.p50 <= q.p90, {
    message: 'range must satisfy p10 <= p50 <= p90',
  })
  .meta({ [KIND_KEY]: 'quantity' });

export type Quantity = z.infer<typeof QuantitySchema>;

/**
 * A number that is deliberately not a quantity (a count, an index, a page size).
 * The reason is required so the exception is visible in review.
 */
export function plainNumber(reason: string) {
  if (reason.trim().length === 0) throw new Error('plainNumber needs a reason');
  return z.number().meta({ [KIND_KEY]: 'plain', description: reason });
}

/** True when the value is a single figure rather than a range. */
export function isPointValue(q: Pick<Quantity, 'p10' | 'p50' | 'p90'>): boolean {
  return q.p10 === q.p50 && q.p50 === q.p90;
}
