#!/usr/bin/env bash
# Checks the monitoring configuration with the real tools (ADR 0019):
# alert rules fire and stay quiet as their tests say, and every config file is valid.
set -euo pipefail
cd "$(dirname "$0")/../infra/observability"
obs="$(pwd)"

echo "alert rules (promtool test rules)"
docker run --rm --entrypoint promtool -v "$obs/prometheus:/etc/prometheus:ro" -w /etc/prometheus/rules \
  prom/prometheus:v3.16.0 test rules resmap.rules.test.yml resmap-data.rules.test.yml resmap-aggregation.rules.test.yml

echo "prometheus config"
docker run --rm --entrypoint promtool -v "$obs/prometheus:/etc/prometheus:ro" \
  prom/prometheus:v3.16.0 check config /etc/prometheus/prometheus.yml

echo "collector config"
docker run --rm -v "$obs/otel-collector.yaml:/etc/otelcol/config.yaml:ro" \
  otel/opentelemetry-collector-contrib:0.166.0 validate --config=/etc/otelcol/config.yaml

echo "loki config"
docker run --rm -v "$obs/loki.yaml:/etc/loki/config.yaml:ro" \
  grafana/loki:3.7.11 -config.file=/etc/loki/config.yaml -verify-config 2>&1 | tail -1

echo "grafana dashboard"
python3 -I ../../scripts/build-dashboard.py --check
