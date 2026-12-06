import { sql, type Kysely } from 'kysely';

/**
 * Audit log: one hash chain per tenant (SPEC C5, ADR 0018).
 *
 * hash = sha256_hex(prev_hash || '\n' || audit_canonical(row))
 *
 * The first row of a tenant links to a genesis value derived from the tenant name. Rows are
 * added only by `append_audit()`, which takes a per-tenant lock, so two requests cannot both
 * link to the same predecessor. The app role may call it and read its own tenant's rows; it
 * may not insert, change or delete rows directly.
 *
 * `audit_canonical()` fixes how a row becomes text: Postgres renders jsonb deterministically,
 * and the time is printed in one fixed UTC format. The verifier reads that text and
 * recomputes every hash and link itself, so it does not trust the function that wrote them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE audit_log (
      tenant    text NOT NULL CHECK (tenant <> ''),
      seq       bigint NOT NULL CHECK (seq > 0),
      at        timestamptz NOT NULL,
      user_id   text NOT NULL,
      action    text NOT NULL,
      params    jsonb NOT NULL,
      prev_hash text NOT NULL,
      hash      text NOT NULL,
      PRIMARY KEY (tenant, seq)
    )
  `.execute(db);

  await sql`
    CREATE FUNCTION audit_canonical(r audit_log) RETURNS text
    LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object(
        'tenant', r.tenant,
        'seq', r.seq,
        'at', to_char(r.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'user', r.user_id,
        'action', r.action,
        'params', r.params
      )::text
    $$
  `.execute(db);

  await sql`
    CREATE FUNCTION audit_genesis(p_tenant text) RETURNS text
    LANGUAGE sql IMMUTABLE AS $$
      SELECT encode(sha256(convert_to('resmap-audit-genesis:' || p_tenant, 'UTF8')), 'hex')
    $$
  `.execute(db);

  await sql`
    CREATE FUNCTION append_audit(p_tenant text, p_user text, p_action text, p_params jsonb)
    RETURNS TABLE (seq bigint, hash text)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE
      last audit_log%ROWTYPE;
      r audit_log%ROWTYPE;
    BEGIN
      -- The definer bypasses row-level security, so check the tenant here: a request may
      -- only write to the chain of the tenant set for its transaction (ADR 0017).
      IF p_tenant IS DISTINCT FROM current_setting('app.tenant', true) THEN
        RAISE EXCEPTION 'audit tenant % does not match the transaction tenant', p_tenant;
      END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended('audit:' || p_tenant, 0));
      SELECT * INTO last FROM audit_log a WHERE a.tenant = p_tenant ORDER BY a.seq DESC LIMIT 1;
      r.tenant := p_tenant;
      r.seq := COALESCE(last.seq, 0) + 1;
      r.at := clock_timestamp();
      r.user_id := p_user;
      r.action := p_action;
      r.params := p_params;
      r.prev_hash := COALESCE(last.hash, audit_genesis(p_tenant));
      r.hash := encode(sha256(convert_to(r.prev_hash || E'\n' || audit_canonical(r), 'UTF8')), 'hex');
      INSERT INTO audit_log VALUES (r.*);
      RETURN QUERY SELECT r.seq, r.hash;
    END
    $$
  `.execute(db);

  // Latest link of every chain, for anchoring (ADR 0018, 3). Heads only: no content.
  await sql`
    CREATE FUNCTION audit_heads() RETURNS TABLE (tenant text, seq bigint, hash text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT DISTINCT ON (a.tenant) a.tenant, a.seq, a.hash
      FROM audit_log a ORDER BY a.tenant, a.seq DESC
    $$
  `.execute(db);

  await sql`ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY`.execute(db);
  await sql`
    CREATE POLICY tenant_isolation ON audit_log FOR SELECT TO resmap_app
      USING (tenant = current_setting('app.tenant', true))
  `.execute(db);
  await sql`REVOKE ALL ON audit_log FROM PUBLIC`.execute(db);
  await sql`GRANT SELECT ON audit_log TO resmap_app`.execute(db);
  for (const fn of [
    'append_audit(text, text, text, jsonb)',
    'audit_heads()',
    'audit_canonical(audit_log)',
    'audit_genesis(text)',
  ]) {
    await sql.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`).execute(db);
    await sql.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO resmap_app`).execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP FUNCTION IF EXISTS audit_heads()`.execute(db);
  await sql`DROP FUNCTION IF EXISTS append_audit(text, text, text, jsonb)`.execute(db);
  await sql`DROP FUNCTION IF EXISTS audit_genesis(text)`.execute(db);
  await sql`DROP FUNCTION IF EXISTS audit_canonical(audit_log)`.execute(db);
  await sql`DROP TABLE IF EXISTS audit_log`.execute(db);
}
