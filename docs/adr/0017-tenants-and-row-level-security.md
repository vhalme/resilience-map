# ADR 0017: Tenants are government bodies; Postgres row-level security keeps them apart

Date: 2026-12-06 · Status: accepted

## Context
Several government bodies will use one deployment. Public evidence (trade statistics, USGS)
and the network built from it are the same for everyone. What a body asks is not: its
scenario runs, data requests and audit trail show what it is worried about. Coding agents
write most of the code here, and a forgotten `WHERE tenant_id = …` is an easy mistake to
make and a hard one to spot in review.

## Decision
1. A tenant is one government body (a ministry, a stockpiling agency). Each user belongs to
   exactly one; Keycloak puts it in the token as the `tenant` claim.
2. Shared, no tenant: evidence, identities, coverage, the network. Tenant-owned: scenario
   runs, and later C4 requests and audit rows.
3. Inside a tenant every analyst may open every run. Another tenant's run answers 404, so
   its existence is not revealed.
4. Enforced twice: the API filters by tenant, and Postgres row-level security does too. The
   API runs each request's queries in one transaction that first sets the tenant with
   `set_config('app.tenant', …, true)` (transaction-local, so a pooled connection never
   keeps it). Policies on tenant-owned tables compare against that setting; with no setting,
   no rows. The app role does not own the tables and cannot bypass RLS.
5. Runs stored before this change move to a `demo` tenant.

## Consequences
- A query that forgets the tenant filter still sees only its own tenant's rows.
- Tests: a query with no tenant set returns nothing; tenant B cannot read or list tenant A's
  run, through the API or directly in SQL.
- Every request that touches tenant data needs a transaction; one small wrapper does it.
- Sharing across tenants (e.g. the Commission seeing a member state's runs) is not in the PoC.
