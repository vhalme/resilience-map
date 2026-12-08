# ADR 0023: Deployment on Kubernetes: who owns what

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08)

## Context
The product must deploy to several places: an EU cloud, a sovereign cloud, on-premise
(TECH-COVERAGE). Locally it runs on Docker Compose. Phase 7 puts it on Kubernetes with
Helm and Terraform, keeping what Compose already guarantees: each operator's database
reachable only by that operator (ADR 0020 decision 2).

## Decisions

1. **Terraform owns the environment; Helm owns our applications.** Terraform creates the
   cluster and what every release relies on: the network plugin, the Postgres operator,
   Keycloak's operator, monitoring, namespaces and their secrets. *Revised 2026-12-08:* no
   ingress controller on kind. The API's session cookies are `__Host-` cookies marked
   Secure, which browsers accept over plain HTTP from `localhost` only, so each public
   service is a NodePort on its own localhost port; in a cloud, an Ingress or Gateway with
   TLS and real hostnames takes over. (ingress-nginx is also retired since 2026.) Our chart
   (`infra/helm/resmap`) deploys our services; `helm upgrade` runs it, from a script
   locally and from CD. *Rejected:* Terraform installing our chart through its Helm
   provider: one command, but every release would live in Terraform state and fight CD.

2. **One namespace per operator, each with its own database, default-deny networking.**
   `resmap-api`, `resmap-aggregator-a`, `resmap-aggregator-b`, `resmap-platform`. Each
   database is its own CloudNativePG cluster in its operator's namespace. NetworkPolicies
   deny everything, then allow only what the design needs (API to its database, each
   aggregator to its database and to the API, ingress to the web app and the API).
   kind's default network plugin ignores NetworkPolicies, so Terraform installs Calico,
   which enforces them; the isolation test runs probe pods in each namespace to prove it.

3. **Third-party pieces from their own projects:** the Keycloak operator, CloudNativePG,
   the Prometheus community and Grafana charts, the OpenTelemetry collector chart. Not
   Bitnami, which moved most of its images behind a subscription in 2025.

4. **Secrets: Kubernetes Secrets created by Terraform from the local `.env` on kind.**
   Nothing secret in git. Terraform's state then holds those secrets, so state stays
   local and git-ignored. Production: an external secret store (a KMS or HSM, ADR 0005),
   named here, not built.

5. **Exoscale (SKS, at-vie-1) is code only for now.** `envs/exoscale` is written and
   checked (`terraform fmt`, `validate`); nothing is created until there is an account and
   a decision to spend. Costs are estimated in its README.

6. **CD deploys for real, to a kind cluster inside CI.** On every push to main: images to
   GHCR, `helm lint`, a Kubernetes schema check (kubeconform). On a tag: CI creates kind,
   applies Terraform, installs the chart, checks health and runs the isolation test in the
   cluster. CD to a lasting cluster is a later switch.

7. **Jobs:** the API's migrations run in an init container of the API (*revised
   2026-12-08:* a pre-install hook would run before the database the same release creates;
   Kysely's migration lock keeps parallel pods safe); the monthly Comext ingest as a
   CronJob with its own Python image; the aggregators migrate their own databases when
   they start, as in Compose.

8. **Terraform, kept compatible with OpenTofu.** The ad names Terraform. OpenTofu, the
   Linux Foundation fork under an open licence, runs the same code; a government buyer may
   prefer it, and nothing here stops that.

## Consequences
- The same chart deploys to kind and to a cloud; only Terraform's environment differs.
- Separation by operator is enforced by the network layer and tested, not only drawn.
- More moving parts than Compose; Compose stays the quick way to run it locally.

## Alternatives
- Raw manifests with Kustomize: fine for one environment, weaker for per-environment
  values and releases.
- One namespace with labels: simpler, but a single misconfigured policy would expose an
  aggregator's database.
