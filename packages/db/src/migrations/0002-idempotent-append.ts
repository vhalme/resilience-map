import { sql, type Kysely } from 'kysely';

/**
 * Idempotent appends. Loaders re-run on the same data release must not duplicate evidence:
 * an observation is the same evidence when source, subject, field, period and received date
 * match. A repeat returns the existing id and writes no new outbox event (nothing changed).
 * A real revision has a later received date, so it is a new observation (a new vintage).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE UNIQUE INDEX observation_evidence_key ON observation (
      source_id, subject_kind, subject_id, field, period_start, period_end, received_at
    )
  `.execute(db);

  await sql`
    CREATE OR REPLACE FUNCTION append_observation(
      p_subject_kind text, p_subject_id text, p_field text, p_material_id text,
      p_p10 double precision, p_p50 double precision, p_p90 double precision, p_unit text,
      p_period_start date, p_period_end date, p_period_from_source boolean,
      p_received_at timestamptz, p_source_id text, p_trust real, p_basis text,
      p_synthetic boolean, p_request_id text
    ) RETURNS bigint
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $fn$
    DECLARE
      new_id bigint;
    BEGIN
      INSERT INTO observation (
        subject_kind, subject_id, field, material_id, p10, p50, p90, unit,
        period_start, period_end, period_from_source, received_at, source_id, trust,
        basis, synthetic, request_id
      ) VALUES (
        p_subject_kind, p_subject_id, p_field, p_material_id, p_p10, p_p50, p_p90, p_unit,
        p_period_start, p_period_end, p_period_from_source, p_received_at, p_source_id,
        p_trust, p_basis, p_synthetic, p_request_id
      )
      ON CONFLICT (source_id, subject_kind, subject_id, field, period_start, period_end, received_at)
        DO NOTHING
      RETURNING id INTO new_id;

      IF new_id IS NULL THEN
        -- Same evidence already stored: return it, emit no event.
        SELECT id INTO new_id FROM observation
         WHERE source_id = p_source_id AND subject_kind = p_subject_kind
           AND subject_id = p_subject_id AND field = p_field
           AND period_start = p_period_start AND period_end = p_period_end
           AND received_at = p_received_at;
        RETURN new_id;
      END IF;

      INSERT INTO outbox (topic, key, payload) VALUES (
        'observation.appended',
        p_subject_kind || ':' || p_subject_id,
        jsonb_build_object('observationId', new_id, 'field', p_field)
      );

      RETURN new_id;
    END
    $fn$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS observation_evidence_key`.execute(db);
}
