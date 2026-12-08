import { Kysely, PostgresDialect, sql, type ColumnType, type Generated } from 'kysely';
import { Migrator, type Migration } from 'kysely/migration';
import pg from 'pg';

/**
 * An aggregator's own database (ADR 0020 decision 2): nothing here is shared with the API or
 * with the other aggregator. Only this directory talks to Postgres (.dependency-cruiser.cjs).
 */

export interface TakenRequestTable {
  request_id: string;
  request: ColumnType<unknown, string, never>;
  invitation: ColumnType<unknown, string, never>;
  government_kid: string;
  deadline: Date;
  taken_at: Date;
  result: ColumnType<unknown, never, string>;
  closed_at: ColumnType<Date | null, never, Date>;
  posted_at: ColumnType<Date | null, never, Date>;
}

export interface SubmissionTable {
  request_id: string;
  owner_id: string;
  submission_id: string;
  enc: string;
  ct: string;
  received_at: Date;
}

export interface EnrolmentCodeTable {
  code_hash: string;
  owner_id: string;
  issued_at: Date;
  expires_at: Date;
  used_at: ColumnType<Date | null, never, Date>;
}

export interface CertificateTable {
  id: Generated<string>;
  owner_id: string;
  owner_kid: string;
  code_hash: string;
  issued_at: Date;
  certificate: ColumnType<unknown, string, never>;
}

export interface AggregatorDatabase {
  taken_request: TakenRequestTable;
  submission: SubmissionTable;
  enrolment_code: EnrolmentCodeTable;
  certificate: CertificateTable;
}

/** `schema` puts every table in one schema: tests use a fresh one each run. */
export function createDb(connectionString: string, schema?: string): Kysely<AggregatorDatabase> {
  if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`bad schema: ${schema}`);
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    ...(schema ? { options: `-c search_path=${schema}` } : {}),
  });
  // An idle connection dying (database restart) is reported as an 'error' event, which
  // would otherwise end the process; the pool reconnects on the next query
  pool.on('error', (err) => {
    console.warn(`idle database connection lost: ${err.message}`);
  });
  return new Kysely<AggregatorDatabase>({ dialect: new PostgresDialect({ pool }) });
}

export async function ping(db: Kysely<AggregatorDatabase>): Promise<void> {
  await sql`SELECT 1`.execute(db);
}

const m0001: Migration = {
  async up(db) {
    await sql`
      CREATE TABLE taken_request (
        request_id     uuid PRIMARY KEY,
        request        jsonb NOT NULL,
        invitation     jsonb NOT NULL,
        government_kid text NOT NULL,
        deadline       timestamptz NOT NULL,
        taken_at       timestamptz NOT NULL,
        result         jsonb,
        closed_at      timestamptz,
        posted_at      timestamptz,
        CHECK ((result IS NULL) = (closed_at IS NULL)),
        CHECK (posted_at IS NULL OR closed_at IS NOT NULL)
      )`.execute(db);
    await sql`
      COMMENT ON TABLE taken_request IS
        'Requests this aggregator checked and took (PROTOCOL.md 5.2), and its signed result once computed'
    `.execute(db);
    await sql`
      CREATE TABLE submission (
        request_id    uuid NOT NULL REFERENCES taken_request ON DELETE CASCADE,
        owner_id      text NOT NULL,
        submission_id uuid NOT NULL,
        enc           text NOT NULL,
        ct            text NOT NULL,
        received_at   timestamptz NOT NULL,
        PRIMARY KEY (request_id, owner_id)
      )`.execute(db);
    await sql`
      COMMENT ON TABLE submission IS
        'The latest submission per owner, as the HPKE ciphertext of the share: decrypted only to compute the result, and deleted when it is (PROTOCOL.md 5.4)'
    `.execute(db);
  },
};

/** B's enrolment records (PROTOCOL.md 5.3). A has the tables too, empty: one schema, two roles. */
const m0002: Migration = {
  async up(db) {
    await sql`
      CREATE TABLE enrolment_code (
        code_hash  text PRIMARY KEY,
        owner_id   text NOT NULL,
        issued_at  timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        used_at    timestamptz,
        CHECK (expires_at > issued_at)
      )`.execute(db);
    await sql`
      COMMENT ON TABLE enrolment_code IS
        'One-time enrolment codes, stored as SHA-256 only (160 random bits each), single use, expiring (ADR 0020 decision 3)'
    `.execute(db);
    await sql`
      CREATE TABLE certificate (
        id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        owner_id    text NOT NULL,
        owner_kid   text NOT NULL,
        code_hash   text NOT NULL UNIQUE REFERENCES enrolment_code,
        issued_at   timestamptz NOT NULL,
        certificate jsonb NOT NULL
      )`.execute(db);
  },
};

const migrations: Record<string, Migration> = {
  '0001-aggregator': m0001,
  '0002-enrolment': m0002,
};

/**
 * `schema` must be given when the tables live outside `public`: the migrator looks for its
 * own bookkeeping table in any schema and would otherwise find the one in `public`.
 */
export async function migrateToLatest(
  db: Kysely<AggregatorDatabase>,
  schema?: string,
): Promise<void> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(migrations) },
    ...(schema ? { migrationTableSchema: schema } : {}),
  });
  const { error } = await migrator.migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error(JSON.stringify(error));
}
