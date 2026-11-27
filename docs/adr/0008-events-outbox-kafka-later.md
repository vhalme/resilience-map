# ADR 0008: Events through a Postgres outbox; Kafka as the scale path

Date: 2026-11-27 · Status: accepted

## Context
New evidence must flow on: a new observation changes derived values, live scenarios and
possibly an analyst's briefing. That needs events. Kafka is the common choice for event
streams, but the ad doesn't name it, and the PoC's data rates are tiny: trade statistics
monthly or yearly, a handful of owner answers per request, a few news items a day. The
append-only observation table is already an ordered, replayable log.

## Decision
1. Writers append observations only through `append_observation()`, a Postgres function that
   inserts the observation and an outbox event in one transaction (transactional outbox).
2. A Node worker claims outbox rows with `FOR UPDATE SKIP LOCKED` and runs the consumers:
   recompute dependents, refresh live scenarios, notify. Delivery is at least once; consumers
   are idempotent.
3. Events go through one `publish` / `subscribe` interface, so the transport can change
   without touching domain code.
4. Scale path: stream the outbox into Kafka with change-data capture (Debezium outbox
   router), same topics and keys. Not built in the PoC.

## Consequences
- No broker to run, monitor or keep consistent with the database; one less service in
  Compose and Helm.
- Events and data can't disagree: they commit together.
- Throughput is bounded by Postgres. Fine for the PoC and well beyond; the interface and the
  CDC relay are the documented way out.
- Tests: atomic write of observation and event; idempotent consumers; no direct inserts into
  `observation` (architecture test).
