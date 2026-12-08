#!/usr/bin/env bash
# The Helm chart (ADR 0023): lints, renders, and checks every resource against the
# Kubernetes schemas and, for CloudNativePG's resources, the community CRD catalogue.
set -euo pipefail
cd "$(dirname "$0")/.."
chart=infra/helm/resmap
helm lint --strict "$chart" >/dev/null
rendered="$(mktemp)"
trap 'rm -f "$rendered"' EXIT
helm template resmap "$chart" > "$rendered"
docker run --rm -v "$rendered:/rendered.yaml:ro" ghcr.io/yannh/kubeconform:v0.7.0 \
  -strict -summary -kubernetes-version 1.33.0 \
  -schema-location default \
  -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json' \
  /rendered.yaml
