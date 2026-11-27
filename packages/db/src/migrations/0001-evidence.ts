import { sql, type Kysely } from 'kysely';

/**
 * Evidence layer, first cut (SPEC §4.5, ADR 0008, ADR 0009).
 *
 * - `observation` is append-only. The application role may read it but not write it;
 *   the only way in is `append_observation()`, which also writes the outbox event in the
 *   same transaction (transactional outbox).
 * - `append_observation()` is SECURITY DEFINER: it runs with the owner's rights, so the
 *   application can append without holding INSERT on the table.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'resmap_app') THEN
        CREATE ROLE resmap_app NOLOGIN;
      END IF;
    END $$;
  `.execute(db);

  await sql`
    CREATE TABLE source (
      id          text PRIMARY KEY,
      name        text NOT NULL,
      kind        text NOT NULL CHECK (kind IN ('statistics','company','news','analyst','generator')),
      url         text,
      licence     text,
      attribution text
    )
  `.execute(db);

  await sql`
    CREATE TABLE observation (
      id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      subject_kind       text NOT NULL CHECK (subject_kind IN ('edge','node','node_group')),
      subject_id         text NOT NULL,
      field              text NOT NULL,
      material_id        text,
      p10                double precision NOT NULL,
      p50                double precision NOT NULL,
      p90                double precision NOT NULL,
      unit               text NOT NULL,
      period_start       date NOT NULL,
      period_end         date NOT NULL,
      period_from_source boolean NOT NULL,
      received_at        timestamptz NOT NULL,
      source_id          text NOT NULL REFERENCES source(id),
      trust              real NOT NULL CHECK (trust BETWEEN 0 AND 1),
      basis              text NOT NULL CHECK (basis IN ('reported','derived','inferred')),
      synthetic          boolean NOT NULL,
      request_id         text,
      created_at         timestamptz NOT NULL DEFAULT now(),
      CHECK (p10 <= p50 AND p50 <= p90),
      CHECK (period_start <= period_end)
    )
  `.execute(db);

  // As-of queries filter on received_at per subject and field.
  await sql`
    CREATE INDEX observation_subject_received
      ON observation (subject_kind, subject_id, field, received_at)
  `.execute(db);

  await sql`
    CREATE TABLE outbox (
      id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      topic        text NOT NULL,
      key          text NOT NULL,
      payload      jsonb NOT NULL,
      created_at   timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz
    )
  `.execute(db);

  await sql`CREATE INDEX outbox_unprocessed ON outbox (id) WHERE processed_at IS NULL`.execute(db);

  await sql`
    CREATE FUNCTION append_observation(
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
      ) RETURNING id INTO new_id;

      INSERT INTO outbox (topic, key, payload) VALUES (
        'observation.appended',
        p_subject_kind || ':' || p_subject_id,
        jsonb_build_object('observationId', new_id, 'field', p_field)
      );

      RETURN new_id;
    END
    $fn$
  `.execute(db);

  await sql`REVOKE ALL ON source, observation, outbox FROM PUBLIC`.execute(db);
  await sql`REVOKE ALL ON FUNCTION append_observation FROM PUBLIC`.execute(db);
  await sql`GRANT USAGE ON SCHEMA public TO resmap_app`.execute(db);
  await sql`GRANT SELECT, INSERT ON source TO resmap_app`.execute(db);
  await sql`GRANT SELECT ON observation TO resmap_app`.execute(db);
  await sql`GRANT SELECT, UPDATE (processed_at) ON outbox TO resmap_app`.execute(db);
  await sql`GRANT EXECUTE ON FUNCTION append_observation TO resmap_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS append_observation`.execute(db);
  await sql`DROP TABLE IF EXISTS outbox, observation, source`.execute(db);
}
