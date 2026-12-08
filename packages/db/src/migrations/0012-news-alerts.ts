import { sql, type Kysely } from 'kysely';

/**
 * News alerts (SPEC C6, ADR 0024): the items read and the events kept from them.
 * - `news_item`: one row per item, its text kept so every alert's quote can be re-checked;
 * - `alert`: one row per event that passed the code checks, with the model and prompt
 *   version that produced it. Append-only, like the evidence: the application may read
 *   and insert, never change. The same event from the same item is stored once.
 * A stated figure is not stored here but as an observation (basis inferred) through
 * append_observation(); `observation_id` links it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE news_item (
      id          text PRIMARY KEY,
      source_id   text NOT NULL REFERENCES source(id),
      title       text NOT NULL,
      url         text,
      published   date NOT NULL,
      text        text NOT NULL,
      synthetic   boolean NOT NULL,
      received_at timestamptz NOT NULL
    )
  `.execute(db);
  await sql`
    CREATE TABLE alert (
      id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      item_id            text NOT NULL REFERENCES news_item(id),
      type               text NOT NULL CHECK (type IN ('export_restriction',
                           'export_restriction_lifted','production_outage','capacity_change','other')),
      country            text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
      product            text NOT NULL,
      effective_from     date,
      stated_share       double precision CHECK (stated_share BETWEEN 0 AND 1),
      stated_capacity_t  double precision,
      quote              text NOT NULL,
      confidence         real NOT NULL CHECK (confidence BETWEEN 0 AND 1),
      period_from_source boolean NOT NULL,
      synthetic          boolean NOT NULL,
      model              text NOT NULL,
      prompt_version     text NOT NULL,
      extracted_at       timestamptz NOT NULL,
      observation_id     bigint REFERENCES observation(id),
      UNIQUE (item_id, type, country, product)
    )
  `.execute(db);
  await sql`COMMENT ON TABLE alert IS 'Supply events from news, checked by code (SPEC C6)'`.execute(
    db,
  );
  await sql`REVOKE ALL ON news_item, alert FROM PUBLIC`.execute(db);
  await sql`GRANT SELECT, INSERT ON news_item, alert TO resmap_app`.execute(db);
}
