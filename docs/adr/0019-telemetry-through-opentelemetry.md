# ADR 0019: All telemetry through OpenTelemetry and one collector

Date: 2026-12-06 · Status: accepted

## Context
SPEC C5 asks for traces, metrics and logs from every service (the Node API now, the Node and
Kotlin platform stand-in, ADR 0021), stored in Prometheus, Loki and Grafana, with dashboards and
alert rules in git. Telemetry from a tool for government users must not carry tokens,
authorization codes or session cookies. Audit anchors (ADR 0018) travel in the log stream.

## Decision
1. Every service uses the OpenTelemetry SDK (Node) or Java agent (Kotlin) and sends traces,
   metrics and logs over OTLP to one OpenTelemetry Collector.
2. The collector removes secrets before anything is stored (authorization and cookie
   headers; `code`, `state` and `session_state` in URLs) and passes data on: metrics to
   Prometheus (its OTLP receiver), logs to Loki (its OTLP endpoint), traces to Tempo.
   Services also redact at the source; the collector is the second line.
3. Metrics are pushed, so Prometheus has no scrape target to mark down. Each service reports
   a heartbeat gauge; "service down" is the heartbeat missing.
4. Alert rules live in git as Prometheus rules and are tested with `promtool test rules` in
   CI: each rule has a test that makes it fire and one that keeps it quiet. Alerts show in
   Prometheus and Grafana; no notification channel in the PoC (Alertmanager in Phase 7).
5. Anchor log lines carry the anchor as JSON in the line itself, so any log store keeps it
   verbatim and `audit:verify --loki` can read it back.
6. Grafana is provisioned from git: data sources, one dashboard, links from logs to traces.

## Consequences
- One pipeline for Node and Kotlin; changing a backend touches the collector only.
- Five more containers locally (collector, Prometheus, Loki, Tempo, Grafana).
- The first alerts are API down, audit anchors missing, error rate and data staleness.
  Aggregator alerts (unreachable, A/B count mismatch) arrive with the aggregators in Phase 5.
