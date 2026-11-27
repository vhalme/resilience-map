import type { GraphNode } from '@resmap/db';
import {
  marketBalance,
  materialStages,
  reachable,
  stageColumn,
  type MarketBalance,
} from '@resmap/domain';
import {
  EvidenceQuery,
  EvidenceResponse,
  NetworkQuery,
  NetworkResponse,
  StartNodesQuery,
  StartNodesResponse,
  type NodeSummaryBody,
  type Quantity,
} from '@resmap/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ErrorResponse } from '../contracts.ts';
import { toQuantity } from '../quantity.ts';
import type { ObservationReader } from '../reader.ts';

function summary(n: GraphNode): NodeSummaryBody {
  return {
    id: n.id,
    kind: n.kind,
    country: n.country,
    name: n.name,
    material: n.material_id,
    company: n.company_name,
    sector: n.sector_name,
    synthetic: n.synthetic,
  };
}

export function registerNetworkRoutes(app: FastifyInstance, reader: ObservationReader): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const name = async (id: string) => (await reader.sourceName(id)) ?? id;

  typed.get(
    '/api/network/start-nodes',
    { schema: { querystring: StartNodesQuery, response: { 200: StartNodesResponse } } },
    async (req) => ({ nodes: (await reader.startNodes(req.query.country)).map(summary) }),
  );

  typed.get(
    '/api/network',
    {
      schema: {
        querystring: NetworkQuery,
        response: { 200: NetworkResponse, 404: ErrorResponse },
      },
    },
    async (req, reply) => {
      const { node, steps, month, asOf } = req.query;
      const graph = await reader.neighbourhood(node, steps);
      if (graph.nodes.length === 0) return reply.code(404).send({ error: `unknown node ${node}` });

      const observed = await reader.latestForMonth({
        subjectIds: graph.edges.map((e) => e.id),
        field: 'volume',
        month: `${month}-01`,
        asOf: asOf ? new Date(asOf) : new Date(),
      });
      const volume = new Map<string, Quantity>();
      for (const o of observed) volume.set(o.subject_id, toQuantity(o, await name(o.source_id)));

      // Only what was active this month: edges with a known value, and the nodes they reach.
      const active = graph.edges.filter((e) => volume.has(e.id));
      const keep = reachable(
        node,
        active.map((e) => ({ from: e.from_node, to: e.to_node })),
        steps,
      );
      const nodes = graph.nodes.filter((n) => keep.has(n.id));
      const edges = active.filter((e) => keep.has(e.from_node) && keep.has(e.to_node));

      // Layout by material stage and role (origins | focus market | users, per material).
      const links = await reader.materialLinks();
      const materials = [
        ...new Set([
          ...graph.edges.map((e) => e.material_id),
          ...links.flatMap((l) => [l.from, l.to]),
        ]),
      ];
      const stages = materialStages(materials, links);
      const focus = graph.nodes.find((n) => n.id === node)!.country;
      const consumed = new Map(graph.edges.map((e) => [e.to_node, e.material_id]));
      const column = (n: GraphNode) =>
        stageColumn(
          {
            id: n.id,
            kind: n.kind,
            country: n.country,
            material: n.material_id ?? consumed.get(n.id) ?? '',
          },
          focus,
          stages,
        );

      // A balance needs all of a market's flows in view: only markets inside the depth limit
      // (not on its boundary, where flows are cut off), and only where something flowed.
      const interior = reachable(
        node,
        active.map((e) => ({ from: e.from_node, to: e.to_node })),
        steps - 1,
      );
      const balances = nodes
        .filter((n) => n.kind === 'market' && interior.has(n.id))
        .map((m) =>
          marketBalance(
            m.id,
            edges.filter((e) => e.to_node === m.id).flatMap((e) => volume.get(e.id) ?? []),
            edges.filter((e) => e.from_node === m.id).flatMap((e) => volume.get(e.id) ?? []),
          ),
        )
        .filter(
          (b): b is MarketBalance => b !== null && (b.inflow.p50 !== 0 || b.knownDraws.p50 !== 0),
        );

      return {
        start: node,
        month,
        nodes: nodes.map((n) => ({ ...summary(n), column: column(n) })),
        edges: edges.map((e) => ({
          id: e.id,
          from: e.from_node,
          to: e.to_node,
          material: e.material_id,
          kind: e.kind,
          synthetic: e.synthetic,
          volume: volume.get(e.id)!,
        })),
        balances,
      };
    },
  );

  typed.get(
    '/api/evidence',
    { schema: { querystring: EvidenceQuery, response: { 200: EvidenceResponse } } },
    async (req) => {
      const { subject, field, asOf } = req.query;
      const rows = await reader.observationsOf({
        subjectId: subject,
        field,
        asOf: asOf ? new Date(asOf) : new Date(),
      });
      const observations = [];
      for (const o of rows) {
        observations.push({
          id: o.id,
          value: toQuantity(o, await name(o.source_id)),
          requestId: o.request_id,
        });
      }
      return { subject, field, observations };
    },
  );
}
