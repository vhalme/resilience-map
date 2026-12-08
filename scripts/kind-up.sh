#!/usr/bin/env bash
# Resilience Map on a local Kubernetes cluster (ADR 0023), in three moves:
#   1. Terraform: the cluster and the environment (network plugin, operators, Keycloak,
#      monitoring, namespaces, secrets from .env)
#   2. our images, built and loaded into the cluster
#   3. Helm: our services
# Run from anywhere; needs Docker, kind, Helm, Terraform and .env (`pnpm keys:dev`).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
. ./.env
set +a
env_dir=infra/terraform/envs/kind

# Terraform reads its inputs from TF_VAR_<name>: the protocol keys from .env
export TF_VAR_tenant_signing_keys="$TENANT_SIGNING_KEYS"
export TF_VAR_aggregator_list="$AGGREGATOR_LIST"
export TF_VAR_government_public_keys="$GOVERNMENT_PUBLIC_KEYS"
export TF_VAR_aggregator_a_hpke_private="$AGGREGATOR_A_HPKE_PRIVATE"
export TF_VAR_aggregator_a_sign_seed="$AGGREGATOR_A_SIGN_SEED"
export TF_VAR_aggregator_a_peer_private="$AGGREGATOR_A_PEER_PRIVATE"
export TF_VAR_aggregator_b_hpke_private="$AGGREGATOR_B_HPKE_PRIVATE"
export TF_VAR_aggregator_b_sign_seed="$AGGREGATOR_B_SIGN_SEED"
export TF_VAR_aggregator_b_peer_private="$AGGREGATOR_B_PEER_PRIVATE"
export TF_VAR_certification_seed="$CERTIFICATION_SEED"
export TF_VAR_platform_api_key="$PLATFORM_API_KEY"

echo "== 1/3 environment (terraform apply)"
terraform -chdir="$env_dir" init -input=false >/dev/null
# The cluster first: the providers that install into it need its address, which does not
# exist until it does (a known Terraform limit when one configuration does both)
terraform -chdir="$env_dir" apply -input=false -auto-approve -target=kind_cluster.resmap
terraform -chdir="$env_dir" apply -input=false -auto-approve

export KUBECONFIG="$PWD/$env_dir/kubeconfig"

echo "== 2/3 images"
for image in $(scripts/build-images.sh); do
  kind load docker-image --name resmap "$image" >/dev/null
  echo "loaded $image"
done

echo "== 3/3 our services (helm upgrade)"
helm upgrade --install resmap infra/helm/resmap --namespace resmap-api --wait --timeout 15m

terraform -chdir="$env_dir" output addresses
echo "kubectl: export KUBECONFIG=$PWD/$env_dir/kubeconfig"
