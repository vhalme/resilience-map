#!/usr/bin/env bash
# Terraform (ADR 0023): formatted, and every environment valid. No credentials needed:
# validate checks the configuration without contacting a provider.
set -euo pipefail
cd "$(dirname "$0")/../infra/terraform"
terraform fmt -check -recursive
for env in envs/*/; do
  terraform -chdir="$env" init -backend=false -input=false >/dev/null
  terraform -chdir="$env" validate -no-color | sed "s|^|$env: |"
done
