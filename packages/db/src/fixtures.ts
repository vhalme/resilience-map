import type { Kysely } from 'kysely';
import type { Database } from './schema.ts';
import { appendObservation, latestObservation, type NewObservation } from './observations.ts';

/**
 * Phase 0 fixture: one clearly synthetic number, used to prove the path from database to
 * screen with provenance. Invented; it describes no real flow.
 */
export const FIXTURE_SOURCE = {
  id: 'fixture-generator',
  name: 'Fixture generator (synthetic)',
  kind: 'generator',
  url: null,
  licence: null,
  attribution: null,
} as const;

export const FIXTURE_SUBJECT = { kind: 'edge', id: 'demo:CN.gallium->DE.gallium' } as const;

export const FIXTURE_OBSERVATION: NewObservation = {
  subjectKind: FIXTURE_SUBJECT.kind,
  subjectId: FIXTURE_SUBJECT.id,
  field: 'volume',
  materialId: 'gallium',
  p10: 13,
  p50: 15.5,
  p90: 18,
  unit: 't/month',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  periodFromSource: true,
  receivedAt: '2026-11-20T08:00:00Z',
  sourceId: FIXTURE_SOURCE.id,
  trust: 0.5,
  basis: 'inferred',
  synthetic: true,
};

/** Idempotent: inserts the fixture only if it isn't there yet. */
export async function seedFixtures(db: Kysely<Database>): Promise<{ inserted: boolean }> {
  await db
    .insertInto('source')
    .values(FIXTURE_SOURCE)
    .onConflict((oc) => oc.doNothing())
    .execute();
  const existing = await latestObservation(db, FIXTURE_SUBJECT.kind, FIXTURE_SUBJECT.id, 'volume');
  if (existing) return { inserted: false };
  await appendObservation(db, FIXTURE_OBSERVATION);
  return { inserted: true };
}
