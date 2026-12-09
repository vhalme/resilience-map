#!/usr/bin/env bash
# The full loop on the Compose stack (SPEC C8, ADR 0022 decision 5): builds and starts the
# stack with compose.e2e.yaml (short deadlines, fast polling), then drives an analyst, the
# owner client and the synthetic owners until a total is released and one is suppressed.
# Needs .env from `pnpm keys:dev` and uv; leaves the stack running.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
. ./.env
set +a
docker compose -f compose.yaml -f compose.e2e.yaml up -d --build --wait \
  postgres migrate keycloak api web aggregator-a-db aggregator-b-db aggregator-a aggregator-b
# The request targets the synthetic companies' sites (group:DE:gaas_wafer), so a fresh stack
# needs the synthetic layer's structure. Idempotent; no volumes, so no Comext download.
(cd ingest && uv run resmap-ingest synthetic --structure-only)
pnpm --filter @resmap/owner-client exec electron-vite build
STACK=1 pnpm --filter @resmap/owner-client exec playwright test e2e/stack.spec.ts
