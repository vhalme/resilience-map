# ADR 0018: Audit log as a per-tenant hash chain, anchored outside the database

Date: 2026-12-06 · Status: accepted

## Context
SPEC C5 asks for a tamper-evident audit log: who ran which scenario, who sent which data
request. A hash chain (each row stores the hash of the row before it) shows when a row was
changed. It cannot show that the newest rows were deleted, or that someone with
administrator rights rewrote the whole chain and recomputed every hash. For that, the latest
hash must also be kept somewhere that person cannot change.

## Decision
1. One chain per tenant (follows ADR 0017): a tenant can verify and export its own chain
   under row-level security without seeing anyone else's.
2. Rows are added only by a database function, `append_audit()`. It locks the tenant's chain,
   computes `hash = sha256(prev_hash || canonical row)` and inserts the row. The app role may
   call the function and read rows; it has no right to insert, update or delete directly.
3. Anchors: every few minutes the API writes, for each tenant, the latest sequence number and
   hash as one structured log line. The line goes to Loki, a separate system with its own
   credentials.
4. A verifier command recomputes each chain, names the first row that fails, and checks the
   chain against the anchors: an anchored row that is missing or has a different hash means
   rows were deleted or the chain was rewritten.
5. Production answer, not built: anchor to an RFC 3161 timestamping authority or to
   write-once object storage, so that no one inside the operator can rewrite history. Once
   `packages/crypto` exists (Phase 4), anchors are also signed with Ed25519.

## Consequences
- Detects a changed row, deleted rows, and a rewritten chain back to the last anchor.
- Does not detect an attacker who controls both the database and Loki, or changes made
  after the last anchor and before the next one. The ADR says so; the demo shows both cases
  that it does catch.
- Appends for one tenant are serialised by the lock. That is fine at audit rates.
- Audit rows record user, tenant, action, parameters and time. For C4 they record the
  request id and the number of contributors, never who contributed.
