# Resilience Map on a local Kubernetes cluster (kind)

ADR 0023. Terraform builds the **environment**; Helm installs **our services** into it.
`scripts/kind-up.sh` does both; this page explains what happens, step by step.

## Before you start

- Docker running, with at least 8 GB of memory for it.
- `brew install kind helm terraform` (or OpenTofu: replace `terraform` with `tofu`).
- The protocol keys in `.env`: `pnpm keys:dev`.

## One command

```sh
scripts/kind-up.sh
```

Then open:

| Address | What |
| --- | --- |
| http://localhost:8090 | the web app (sign in as `ana` / `ana-local`) |
| http://localhost:8100 | the API (the owner client's `API_URL`) |
| http://localhost:8190 | Keycloak |
| http://localhost:8201, :8202 | aggregators A and B |
| http://localhost:8400 | the platform stand-in |
| http://localhost:8300 | Grafana |

`kubectl` needs this cluster's own kubeconfig (your `~/.kube/config` is not touched):

```sh
export KUBECONFIG=$PWD/infra/terraform/envs/kind/kubeconfig
kubectl get pods -A
```

## What Terraform does, file by file

Terraform reads every `.tf` file in this folder together; the split is for reading.

| File | What it declares |
| --- | --- |
| `versions.tf` | Which providers (plugins) to use, pinned, and how they connect to the cluster. The state stays local. |
| `cluster.tf` | The kind cluster: one node in Docker, no default network plugin, and the localhost ports. |
| `platform.tf` | Calico (enforces NetworkPolicies), CloudNativePG (Postgres), the Keycloak operator, and Keycloak with our realm (`infra/helm/identity`). |
| `namespaces.tf` | One namespace per operator, and the secrets our chart expects, from `.env`. |
| `monitoring.tf` | Prometheus, Loki, Tempo, Grafana and the collector, configured from `infra/observability`. |
| `variables.tf` | The inputs: ports, whether to install monitoring, and the secrets. |
| `outputs.tf` | What Terraform prints at the end: the addresses. |

The three commands the script runs:

1. `terraform init`: downloads the providers named in `versions.tf`, checked against
   `.terraform.lock.hcl` (committed, so everyone gets the same ones).
2. `terraform apply`: compares what is declared with what exists (the **state**, in
   `terraform.tfstate`) and creates or changes only the difference. Run it twice: the
   second time it changes nothing. The script applies in two goes: first only the cluster
   (`-target=kind_cluster.resmap`), then everything. The providers that install into the
   cluster need its address, which does not exist before the cluster does; this is a
   known Terraform limit when one configuration creates a cluster and fills it.
3. The secrets come in as `TF_VAR_<name>` environment variables, set from `.env` by the
   script. Terraform keeps them in its state, which is why the state never leaves this
   machine (`.gitignore`).

To see what a change would do without doing it: `terraform -chdir=infra/terraform/envs/kind plan`
(with the same `TF_VAR_*` set; the script shows how).

## Our services

After Terraform, the script builds our images, loads them into the cluster (kind cannot
pull from your local Docker), and runs:

```sh
helm upgrade --install resmap infra/helm/resmap --namespace resmap-api --wait
```

The chart deploys the API, the web app, aggregators A and B, the platform stand-in, the
monthly ingest, a Postgres per operator, and the NetworkPolicies between them.

## Taking it down

```sh
terraform -chdir=infra/terraform/envs/kind destroy   # with the TF_VAR_* set
# or simply: kind delete cluster --name resmap, then delete terraform.tfstate*
```

## What differs in a cloud (`envs/exoscale`)

The chart stays the same. The environment changes: a managed cluster instead of kind, an
Ingress or Gateway with TLS and real hostnames instead of localhost ports, a managed or
operator-run Postgres, and secrets from a secret store instead of `.env`.
