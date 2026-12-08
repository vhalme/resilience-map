import { z } from 'zod';
import { plainNumber, QuantitySchema } from '../quantity.ts';
import { Month } from './markets.ts';

/** Supply-network contracts (SPEC 5, screen 4). Every quantity is a Quantity. */

export const NodeSummary = z.object({
  id: z.string(),
  kind: z.enum(['market', 'site']),
  country: z.string(),
  name: z.string(),
  material: z.string().nullable(),
  company: z.string().nullable(),
  sector: z.string().nullable(),
  synthetic: z.boolean(),
});

export const StartNodesQuery = z.object({
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .default('DE'),
});
export const StartNodesResponse = z.object({ nodes: z.array(NodeSummary) });

export const NetworkQuery = z.object({
  node: z.string().min(1),
  steps: z.coerce.number().int().min(1).max(3).default(2),
  month: Month,
  asOf: z.iso.datetime({ offset: true }).optional(),
});

export const NetworkResponse = z.object({
  start: z.string(),
  month: Month,
  nodes: z.array(
    NodeSummary.extend({
      column: plainNumber('layout column by material stage and role, not a quantity'),
    }),
  ),
  edges: z.array(
    z.object({
      id: z.string(),
      from: z.string(),
      to: z.string(),
      material: z.string(),
      kind: z.enum(['trade', 'draw', 'output', 'direct']),
      synthetic: z.boolean(),
      /** only edges with a known value in the month are returned */
      volume: QuantitySchema,
    }),
  ),
  balances: z.array(
    z.object({
      market: z.string(),
      inflow: QuantitySchema,
      knownDraws: QuantitySchema,
      residual: QuantitySchema,
      /** SPEC C1: known draws exceed this month's supply (flagged, never fixed) */
      flag: z.enum(['draws_exceed_supply']).nullable(),
    }),
  ),
});

export const EvidenceQuery = z.object({
  subject: z.string().min(1),
  field: z.string().min(1).default('volume'),
  asOf: z.iso.datetime({ offset: true }).optional(),
});

export const EvidenceResponse = z.object({
  subject: z.string(),
  field: z.string(),
  observations: z.array(
    z.object({ id: z.string(), value: QuantitySchema, requestId: z.string().nullable() }),
  ),
});

export type NetworkResponseBody = z.infer<typeof NetworkResponse>;
export type EvidenceResponseBody = z.infer<typeof EvidenceResponse>;
export type NodeSummaryBody = z.infer<typeof NodeSummary>;
