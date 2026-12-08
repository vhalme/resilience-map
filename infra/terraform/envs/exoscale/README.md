# Exoscale SKS, Vienna (at-vie-1): code only

ADR 0023 decision 5. This environment is written and checked (`pnpm check:terraform`:
format and validate) but has never been applied: that needs an Exoscale account and a
decision to spend money.

## What it creates

| Resource | Why |
| --- | --- |
| SKS cluster, service level `pro` | Managed Kubernetes control plane with an SLA; `starter` has none |
| Node pool: 3 × `standard.medium`, 50 GB disks | Room for our services, the operators and monitoring; spread over hosts by an anti-affinity group |
| Security group | Only what SKS needs between nodes (kubelet, Calico VXLAN); no public NodePorts |
| Kubeconfig (24 h) | Administrator access, written locally, git-ignored |

SKS runs Calico by default, which enforces our NetworkPolicies, so unlike kind nothing
installs a network plugin.

## What it costs

Billed by Exoscale: the SKS `pro` control plane, three `standard.medium` instances running
all month, their block storage, the volumes CloudNativePG and monitoring request, the
load balancer in front of the Ingress, and traffic. Price these on
https://www.exoscale.com/pricing/ before applying; the PoC states no figure it has not
checked. A `starter` control plane and smaller nodes cut the cost for a demo.

## What is still to do before it serves anything

- The platform layer (CloudNativePG, Keycloak, monitoring, namespaces, secrets) is the
  same as `envs/kind/platform.tf`, `namespaces.tf` and `monitoring.tf`; the step before a
  real deployment is to move those into a shared module used by both environments.
- Public access: an Ingress or Gateway controller with TLS and real hostnames, behind an
  Exoscale network load balancer, replaces kind's localhost ports.
- Secrets from a secret store instead of `.env`; Terraform state in an encrypted shared
  backend (an SOS bucket through the S3 backend) instead of a local file.

## Applying it, when the time comes

```sh
export TF_VAR_exoscale_api_key=... TF_VAR_exoscale_api_secret=...
terraform -chdir=infra/terraform/envs/exoscale init
terraform -chdir=infra/terraform/envs/exoscale plan    # read it before you apply
```
