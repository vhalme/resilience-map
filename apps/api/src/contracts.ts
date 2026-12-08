import {
  ErrorResponse,
  ImportsQuery,
  ImportsResponse,
  ImportsSeriesQuery,
  ImportsSeriesResponse,
  LogoutResponse,
  MarketParams,
  AggregationRequests,
  OwnerInbox,
  DataRequestList,
  DataRequestParams,
  DataRequestResponse,
  KeyDirectory,
  ResultAccepted,
  QuantitySchema,
  EvidenceQuery,
  EvidenceResponse,
  NetworkQuery,
  NetworkResponse,
  StartNodesQuery,
  StartNodesResponse,
  ScenarioResponse,
  AlertsResponse,
} from '@resmap/shared';
import { z } from 'zod';
import { Principal, type Access } from './auth/principal.ts';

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
  LogoutResponse,
  MarketParams,
};

/** Who is logged in (web app). The same shape for every client. */
export const MeResponse = Principal;

export const LoginQuery = z.object({
  /** Path on this site to return to after login; anything else falls back to "/" */
  returnTo: z.string().max(512).optional(),
});

export const CallbackQuery = z.object({
  code: z.string().optional(),
  state: z.string().optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
  session_state: z.string().optional(),
  iss: z.string().optional(),
});

/** Reads and runs scenarios: analysts, and admins (who are analysts of their tenant too). */
const ANALYST: Access = ['analyst', 'admin'];
/** The aggregators' service accounts (ADR 0020 decision 1); no person has this role. */
const AGGREGATOR: Access = ['aggregator'];
/** A company's login in the owner client (ADR 0022 decision 2) */
const OWNER: Access = ['owner'];

/**
 * `access` says who may call each route (ADR 0016); the auth hook enforces it and the
 * architecture test checks that every route declares one.
 */
export const routes = [
  {
    method: 'GET',
    url: '/api/health',
    access: 'public',
    response: { 200: HealthResponse },
  },
  {
    method: 'GET',
    url: '/api/demo/value',
    access: ANALYST,
    querystring: DemoValueQuery,
    response: { 200: DemoValueResponse, 404: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/markets/:market/:material/imports',
    access: ANALYST,
    params: MarketParams,
    querystring: ImportsQuery,
    response: { 200: ImportsResponse, 404: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/markets/:market/:material/imports/series',
    access: ANALYST,
    params: MarketParams,
    querystring: ImportsSeriesQuery,
    response: { 200: ImportsSeriesResponse },
  },
  {
    method: 'GET',
    url: '/api/network/start-nodes',
    access: ANALYST,
    querystring: StartNodesQuery,
    response: { 200: StartNodesResponse },
  },
  {
    method: 'GET',
    url: '/api/network',
    access: ANALYST,
    querystring: NetworkQuery,
    response: { 200: NetworkResponse, 404: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/evidence',
    access: ANALYST,
    querystring: EvidenceQuery,
    response: { 200: EvidenceResponse },
  },
  {
    method: 'GET',
    url: '/api/alerts',
    access: ANALYST,
    response: { 200: AlertsResponse },
  },
  {
    method: 'POST',
    url: '/api/scenarios',
    access: ANALYST,
    response: { 201: ScenarioResponse, 403: ErrorResponse, 422: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/scenarios/:id',
    access: ANALYST,
    response: { 200: ScenarioResponse, 403: ErrorResponse, 404: ErrorResponse },
  },
  {
    method: 'POST',
    url: '/api/requests',
    access: ANALYST,
    response: {
      201: DataRequestResponse,
      403: ErrorResponse,
      422: ErrorResponse,
      503: ErrorResponse,
    },
  },
  {
    method: 'GET',
    url: '/api/requests',
    access: ANALYST,
    response: { 200: DataRequestList, 403: ErrorResponse, 503: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/requests/:id',
    access: ANALYST,
    params: DataRequestParams,
    response: {
      200: DataRequestResponse,
      403: ErrorResponse,
      404: ErrorResponse,
      503: ErrorResponse,
    },
  },
  {
    method: 'GET',
    url: '/api/owner/requests',
    access: OWNER,
    response: { 200: OwnerInbox, 403: ErrorResponse, 503: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/aggregation/requests',
    access: AGGREGATOR,
    response: { 200: AggregationRequests, 503: ErrorResponse },
  },
  {
    method: 'POST',
    url: '/api/aggregation/results',
    access: AGGREGATOR,
    response: {
      202: ResultAccepted,
      409: ErrorResponse,
      422: ErrorResponse,
      503: ErrorResponse,
    },
  },
  {
    method: 'GET',
    url: '/api/keys',
    access: 'public',
    response: { 200: KeyDirectory, 503: ErrorResponse },
  },
  {
    method: 'GET',
    url: '/api/auth/login',
    access: 'public',
    querystring: LoginQuery,
    response: {},
  },
  {
    method: 'GET',
    url: '/api/auth/callback',
    access: 'public',
    querystring: CallbackQuery,
    response: {},
  },
  { method: 'GET', url: '/api/auth/me', access: 'authenticated', response: { 200: MeResponse } },
  { method: 'POST', url: '/api/auth/logout', access: 'public', response: { 200: LogoutResponse } },
] as const satisfies readonly {
  method: string;
  url: string;
  access: Access;
  params?: z.ZodType;
  querystring?: z.ZodType;
  response: Record<number, z.ZodType>;
}[];
