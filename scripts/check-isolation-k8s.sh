#!/usr/bin/env bash
# ADR 0020 decision 2 / ADR 0023 decision 2 in the cluster: each operator's database is
# reachable only from that operator's pods. Probe pods carry the real apps' labels, so
# the real NetworkPolicies apply to them; each tries a TCP connection to every database.
# Controls: each app reaches its own database (otherwise "closed" would prove nothing).
#   KUBECONFIG=infra/terraform/envs/kind/kubeconfig scripts/check-isolation-k8s.sh
set -euo pipefail

declare_db() { echo "$1-rw.$2.svc.cluster.local"; }
API_DB=$(declare_db api-db resmap-api)
A_DB=$(declare_db aggregator-db resmap-aggregator-a)
B_DB=$(declare_db aggregator-db resmap-aggregator-b)

failed=0
# namespace, app label, database host, expected
probe() {
  local ns=$1 app=$2 host=$3 want=$4 got pod="probe-$RANDOM"
  # Run, wait until it finishes, then read its log: `kubectl run -i` can miss the output of
  # a pod that is done before it attaches
  kubectl -n "$ns" run "$pod" --restart=Never --quiet \
    --image=busybox:1.37 --labels="app.kubernetes.io/name=$app" \
    --overrides='{"spec":{"automountServiceAccountToken":false}}' \
    --command -- sh -c "nc -z -w 3 $host 5432 && echo open || echo closed" >/dev/null
  kubectl -n "$ns" wait "pod/$pod" --for=jsonpath='{.status.phase}'=Succeeded --timeout=90s >/dev/null
  got=$(kubectl -n "$ns" logs "$pod" | tail -1)
  kubectl -n "$ns" delete pod "$pod" --wait=false >/dev/null
  if [[ "$got" == "$want" ]]; then mark="ok  "; else mark="FAIL"; failed=1; fi
  printf '%s %-20s %-11s -> %-52s %s (expected %s)\n' "$mark" "$ns" "$app" "$host" "$got" "$want"
}

probe resmap-api api "$API_DB" open
probe resmap-aggregator-a aggregator "$A_DB" open
probe resmap-aggregator-b aggregator "$B_DB" open
probe resmap-api api "$A_DB" closed
probe resmap-api api "$B_DB" closed
probe resmap-aggregator-a aggregator "$B_DB" closed
probe resmap-aggregator-a aggregator "$API_DB" closed
probe resmap-aggregator-b aggregator "$A_DB" closed
probe resmap-aggregator-b aggregator "$API_DB" closed
# A pod that is not one of ours, in the API's own namespace, gets nowhere either
probe resmap-api intruder "$API_DB" closed
probe resmap-platform platform "$API_DB" closed

if [[ $failed -ne 0 ]]; then
  echo "network isolation broken in the cluster"
  exit 1
fi
echo "network isolation holds in the cluster: each database only from its own operator"
