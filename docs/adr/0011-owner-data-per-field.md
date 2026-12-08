# ADR 0011: Owner data travels by field, on the narrowest path that answers the question

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08; records decisions built in Phases 4-6)

## Context
Companies hold the figures that public data lacks: stock, spare capacity, consumption,
supplier links. Some are harmless to share, some are the guarded data the ad names
("answering these questions with data that its owners guard closely"). One rule for all
would either expose too much or make useful data unreachable.

## Decision
Each field has its own path (SPEC 4.4), decided once, in the spec, not per request:
- **Stock and spare capacity:** confidential totals only. Asked through a signed request
  (C4) to a group of owners; the answer is secret-shared on the owner's machine (C8) and
  released as a total only if at least k answered (k >= 3, default 5). The only fields a
  request may ask for (`CreateDataRequest.field`).
- **Stock per site, named:** only from the corporate platform, only with the owner's
  consent for this deployment, and only as a reported reading, never the platform's own
  derived figures (ADR 0021, SPEC C2a).
- **Capacity, consumption, supplier links:** shared observations, like any other source
  (they are not built as owner inputs in the PoC).
- A request's **legal basis** is part of the signed request and shown first in the owner
  client; an emergency basis (IMERA) could override a path with named figures, which the
  PoC does not build.

## Consequences
- The analyst learns a total and how many answered, never who or what (PROTOCOL.md 1).
- A field cannot drift to a looser path without a spec change and an ADR.
- Totals from requests are observations like any other, with the request as provenance.

## Alternatives
- One confidential path for everything: safe, but stock readings that owners are willing
  to share per site (via the platform) would be lost.
- Per-request choice of path: flexible, but every request becomes a privacy decision an
  analyst makes alone.
