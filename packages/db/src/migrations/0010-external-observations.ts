import { sql, type Kysely } from 'kysely';

/**
 * Observations from another organisation's system (SPEC C2a, ADR 0021):
 * - `consent_ref`: the owner's consent under which a figure crossed; shown with it;
 * - `external_id`: the id the source gave the item (a platform's reading id). Unique per
 *   source, so fetching the same item again, even at another time (a new received date),
 *   adds nothing;
 * - `ingest_cursor`: where each feed's ingest has read up to, and what its last run
 *   stored and dropped.
 * append_observation() gains the two values as optional last parameters, so existing
 * callers are unchanged.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE observation ADD COLUMN consent_ref text, ADD COLUMN external_id text`.execute(
    db,
  );
  await sql`
    CREATE UNIQUE INDEX observation_external_id ON observation (source_id, external_id)
      WHERE external_id IS NOT NULL
  `.execute(db);
  await sql`
    COMMENT ON COLUMN observation.consent_ref IS
      'The owner''s consent under which this figure was shared (ADR 0021 decision 6)'
  `.execute(db);

  await sql`
    DROP FUNCTION append_observation(
      text, text, text, text, double precision, double precision, double precision, text,
      date, date, boolean, timestamptz, text, real, text, boolean, text
    )
  `.execute(db);
  await sql`
    CREATE FUNCTION append_observation(
      p_subject_kind text, p_subject_id text, p_field text, p_material_id text,
      p_p10 double precision, p_p50 double precision, p_p90 double precision, p_unit text,
      p_period_start date, p_period_end date, p_period_from_source boolean,
      p_received_at timestamptz, p_source_id text, p_trust real, p_basis text,
      p_synthetic boolean, p_request_id text,
      p_consent_ref text DEFAULT NULL, p_external_id text DEFAULT NULL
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
        basis, synthetic, request_id, consent_ref, external_id
      ) VALUES (
        p_subject_kind, p_subject_id, p_field, p_material_id, p_p10, p_p50, p_p90, p_unit,
        p_period_start, p_period_end, p_period_from_source, p_received_at, p_source_id,
        p_trust, p_basis, p_synthetic, p_request_id, p_consent_ref, p_external_id
      )
      -- Either key: the same evidence (0002), or the same item from the same source
      ON CONFLICT DO NOTHING
      RETURNING id INTO new_id;

      IF new_id IS NULL THEN
        -- Already stored: return it, emit no event.
        IF p_external_id IS NOT NULL THEN
          SELECT id INTO new_id FROM observation
           WHERE source_id = p_source_id AND external_id = p_external_id;
        END IF;
        IF new_id IS NULL THEN
          SELECT id INTO new_id FROM observation
           WHERE source_id = p_source_id AND subject_kind = p_subject_kind
             AND subject_id = p_subject_id AND field = p_field
             AND period_start = p_period_start AND period_end = p_period_end
             AND received_at = p_received_at;
        END IF;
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
  await sql`REVOKE ALL ON FUNCTION append_observation FROM PUBLIC`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION append_observation TO resmap_app`.execute(db);

  await sql`
    CREATE TABLE ingest_cursor (
      feed       text PRIMARY KEY,
      cursor     text,
      updated_at timestamptz NOT NULL,
      last_run   jsonb NOT NULL
    )
  `.execute(db);
  await sql`
    COMMENT ON TABLE ingest_cursor IS
      'Per external feed: where ingest has read up to, and its last run''s stored and dropped counts'
  `.execute(db);
  await sql`REVOKE ALL ON ingest_cursor FROM PUBLIC`.execute(db);
  await sql`GRANT SELECT, INSERT, UPDATE ON ingest_cursor TO resmap_app`.execute(db);
}
