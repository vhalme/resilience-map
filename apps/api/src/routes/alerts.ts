import type { AlertRow } from '@resmap/db';
import { AlertsResponse, type AlertBody, type Quantity } from '@resmap/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { ObservationReader } from '../reader.ts';

/** A stated figure as a Quantity: basis inferred, the alert's confidence and provenance */
function stated(a: AlertRow, value: number, unit: string): Quantity {
  const start = a.effective_from ?? a.published;
  return {
    p10: value,
    p50: value,
    p90: value,
    unit,
    confidence: a.confidence,
    basis: 'inferred',
    synthetic: a.synthetic,
    source: { id: a.source_id, name: a.source_name },
    period: { start, end: start, fromSource: a.period_from_source },
    receivedAt: a.extracted_at.toISOString(),
  };
}

export function toAlertBody(a: AlertRow): AlertBody {
  // The engine models gallium supply from an origin: only those events open a scenario
  const modelled = a.type === 'export_restriction' && a.product === 'gallium';
  return {
    id: a.id,
    type: a.type,
    country: a.country,
    product: a.product,
    effectiveFrom: a.effective_from,
    stated: {
      share: a.stated_share === null ? null : stated(a, a.stated_share, 'share'),
      capacity:
        a.stated_capacity_t === null ? null : stated(a, a.stated_capacity_t * 1000, 'kg/year'),
    },
    confidence: String(a.confidence),
    quote: a.quote,
    synthetic: a.synthetic,
    item: {
      id: a.item_id,
      title: a.title,
      url: a.url,
      published: a.published,
      source: { id: a.source_id, name: a.source_name, licence: a.licence },
    },
    extractedBy: {
      model: a.model,
      promptVersion: a.prompt_version,
      at: a.extracted_at.toISOString(),
    },
    scenario: modelled
      ? {
          origin: a.country,
          remaining: String(a.stated_share ?? 0),
          remainingFrom: a.stated_share === null ? 'assumed' : 'stated',
        }
      : null,
  };
}

export function registerAlertRoutes(app: FastifyInstance, reader: ObservationReader): void {
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/alerts', { schema: { response: { 200: AlertsResponse } } }, async () => ({
      alerts: (await reader.alerts()).map(toAlertBody),
    }));
}
