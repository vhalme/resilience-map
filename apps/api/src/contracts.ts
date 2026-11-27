import {
  ErrorResponse,
  ImportsQuery,
  ImportsResponse,
  ImportsSeriesQuery,
  ImportsSeriesResponse,
  MarketParams,
  QuantitySchema,
  EvidenceQuery,
  EvidenceResponse,
  NetworkQuery,
  NetworkResponse,
  StartNodesQuery,
  StartNodesResponse,
  ScenarioResponse,
} from '@resmap/shared';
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

export {
  ErrorResponse,
  ImportsQuery,
  ImportsResponse,
  ImportsSeriesQuery,
  ImportsSeriesResponse,
  MarketParams,
};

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
  {
    method: 'GET',
    url: '/api/network/start-nodes',
    querystring: StartNodesQuery,
    response: { 200: StartNodesResponse },
  },
  {
    method: 'GET',
    url: '/api/network',
    querystring: NetworkQuery,
    response: { 200: NetworkResponse, 404: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/evidence',
    querystring: EvidenceQuery,
    response: { 200: EvidenceResponse },
  },
  {
    method: 'POST',
    url: '/api/scenarios',
    response: { 201: ScenarioResponse, 422: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/scenarios/:id',
    response: { 200: ScenarioResponse, 404: ErrorResponse },
  },
] as const;
