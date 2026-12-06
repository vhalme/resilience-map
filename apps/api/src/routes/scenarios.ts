import { randomUUID } from 'node:crypto';
import { ScenarioParams, ScenarioRequest, ScenarioResponse } from '@resmap/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ErrorResponse } from '../contracts.ts';
import type { ObservationReader } from '../reader.ts';
import { scenarioRuns } from '../telemetry/metrics.ts';
import { ENGINE_VERSION, loadScenarioData, runScenario } from '../scenario/service.ts';

export function registerScenarioRoutes(app: FastifyInstance, reader: ObservationReader): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.post(
    '/api/scenarios',
    {
      schema: {
        body: ScenarioRequest,
        response: { 201: ScenarioResponse, 403: ErrorResponse, 422: ErrorResponse },
      },
    },
    async (req, reply) => {
      const tenant = req.principal?.tenant;
      if (!tenant) return reply.code(403).send({ error: 'your account has no tenant' });
      const asOf = req.body.asOf ? new Date(req.body.asOf) : new Date();
      let data;
      try {
        data = await loadScenarioData(reader, req.body, asOf);
      } catch (e) {
        return reply
          .code(422)
          .send({ error: e instanceof Error ? e.message : 'cannot build scenario' });
      }
      const result = runScenario(data, req.body, { id: randomUUID(), asOf });
      await reader.insertScenarioRun({
        id: result.id,
        tenant,
        createdBy: req.principal!.userId,
        asOf,
        engineVersion: ENGINE_VERSION,
        assumptions: { ...req.body, asOf: asOf.toISOString() },
        result,
      });
      scenarioRuns.add(1, { tenant });
      return reply.code(201).send(result);
    },
  );

  typed.get(
    '/api/scenarios/:id',
    {
      schema: {
        params: ScenarioParams,
        response: { 200: ScenarioResponse, 403: ErrorResponse, 404: ErrorResponse },
      },
    },
    async (req, reply) => {
      const tenant = req.principal?.tenant;
      if (!tenant) return reply.code(403).send({ error: 'your account has no tenant' });
      const run = await reader.getScenarioRun(req.params.id, {
        tenant,
        userId: req.principal!.userId,
      });
      if (!run) return reply.code(404).send({ error: 'no such scenario run' });
      return ScenarioResponse.parse(run.result);
    },
  );
}
