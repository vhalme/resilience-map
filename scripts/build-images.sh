#!/usr/bin/env bash
# Builds every image the chart deploys (ADR 0023) as <prefix><name>:<tag>.
#   scripts/build-images.sh                    -> resmap/api:dev ... (for kind)
#   PREFIX=ghcr.io/o/resmap- TAG=v1 scripts/build-images.sh   (CI, before pushing)
set -euo pipefail
cd "$(dirname "$0")/.."
prefix="${PREFIX:-resmap/}"
tag="${TAG:-dev}"
for target in migrate api web aggregator; do
  docker build -q --target "$target" -t "${prefix}${target}:${tag}" . >/dev/null
  echo "${prefix}${target}:${tag}"
done
docker build -q -t "${prefix}platform:${tag}" services/platform >/dev/null
echo "${prefix}platform:${tag}"
docker build -q -t "${prefix}ingest:${tag}" ingest >/dev/null
echo "${prefix}ingest:${tag}"
