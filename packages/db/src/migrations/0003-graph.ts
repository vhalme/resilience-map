import { sql, type Kysely } from 'kysely';

/**
 * Supply network identity (SPEC 4.2, 4.3). These tables say what exists and how it is
 * connected; every number about it stays in `observation`. The application role may add
 * rows (loaders and the generator create nodes and edges as they meet them) but never
 * change or delete them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE material (
      id   text PRIMARY KEY,
      name text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('commodity','engineered')),
      unit text NOT NULL
    )
  `.execute(db);

  await sql`
    CREATE TABLE material_link (
      from_material text NOT NULL REFERENCES material(id),
      to_material   text NOT NULL REFERENCES material(id),
      kind          text NOT NULL CHECK (kind IN ('input_to','substitute_for')),
      coefficient   double precision,
      source_id     text NOT NULL REFERENCES source(id),
      PRIMARY KEY (from_material, to_material, kind)
    )
  `.execute(db);

  await sql`
    CREATE TABLE sector (
      id       text PRIMARY KEY,
      name     text NOT NULL,
      priority boolean NOT NULL DEFAULT false
    )
  `.execute(db);

  await sql`
    CREATE TABLE company (
      id           text PRIMARY KEY,
      name         text NOT NULL,
      country      text NOT NULL,
      identifiers  jsonb NOT NULL DEFAULT '{}'::jsonb,
      synthetic    boolean NOT NULL
    )
  `.execute(db);

  await sql`
    CREATE TABLE node (
      id          text PRIMARY KEY,
      kind        text NOT NULL CHECK (kind IN ('market','site')),
      country     text NOT NULL,
      material_id text REFERENCES material(id),
      company_id  text REFERENCES company(id),
      sector_id   text REFERENCES sector(id),
      name        text NOT NULL,
      synthetic   boolean NOT NULL,
      CHECK (kind <> 'market' OR (material_id IS NOT NULL AND company_id IS NULL)),
      CHECK (kind <> 'site' OR (company_id IS NOT NULL AND sector_id IS NOT NULL))
    )
  `.execute(db);

  await sql`
    CREATE TABLE site_material (
      site_id     text NOT NULL REFERENCES node(id),
      material_id text NOT NULL REFERENCES material(id),
      role        text NOT NULL CHECK (role IN ('consumes','produces')),
      PRIMARY KEY (site_id, material_id, role)
    )
  `.execute(db);

  await sql`
    CREATE TABLE edge (
      id          text PRIMARY KEY,
      from_node   text NOT NULL REFERENCES node(id),
      to_node     text NOT NULL REFERENCES node(id),
      material_id text NOT NULL REFERENCES material(id),
      kind        text NOT NULL CHECK (kind IN ('trade','draw','output','direct')),
      synthetic   boolean NOT NULL,
      CHECK (from_node <> to_node)
    )
  `.execute(db);
  await sql`CREATE INDEX edge_from ON edge (from_node)`.execute(db);
  await sql`CREATE INDEX edge_to ON edge (to_node)`.execute(db);

  for (const table of [
    'material',
    'material_link',
    'sector',
    'company',
    'node',
    'site_material',
    'edge',
  ]) {
    await sql`REVOKE ALL ON ${sql.table(table)} FROM PUBLIC`.execute(db);
    await sql`GRANT SELECT, INSERT ON ${sql.table(table)} TO resmap_app`.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS edge, site_material, node, company, sector, material_link, material`.execute(
    db,
  );
}
