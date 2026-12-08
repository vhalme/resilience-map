# What every release relies on (ADR 0023 decision 1): the network plugin, the Postgres
# operator, Keycloak's operator and the Keycloak instance with its realm.

locals {
  repo  = abspath("${path.module}/../../../..")
  realm = jsondecode(file("${local.repo}/infra/keycloak/resmap-realm.json"))
  # The local client secrets, read from the realm so they always match it
  client_secret = { for c in local.realm.clients : c.clientId => try(c.secret, null) }
}

# Calico: pod networking that enforces NetworkPolicies (kind's default ignores them).
# Its resource definitions come first, applied the way Calico's docs do it: as a manifest
# (as a Helm release they exceed the 1 MB a Kubernetes Secret may hold).
data "http" "calico_crds" {
  url = "https://raw.githubusercontent.com/projectcalico/calico/v3.33.1/manifests/operator-crds.yaml"
}

data "kubectl_file_documents" "calico_crds" {
  content = data.http.calico_crds.response_body
}

resource "kubectl_manifest" "calico_crds" {
  for_each          = data.kubectl_file_documents.calico_crds.manifests
  yaml_body         = each.value
  server_side_apply = true
}

resource "helm_release" "calico" {
  name             = "calico"
  repository       = "https://docs.tigera.io/calico/charts"
  chart            = "tigera-operator"
  version          = "v3.33.1"
  namespace        = "tigera-operator"
  create_namespace = true
  wait             = true
  timeout          = 600
  depends_on       = [kubectl_manifest.calico_crds]
  values = [yamlencode({
    installation = {
      calicoNetwork = {
        ipPools = [{ cidr = "192.168.0.0/16", encapsulation = "VXLAN" }]
      }
    }
  })]
}

# CloudNativePG: one Postgres cluster per operator, declared in our charts
resource "helm_release" "cnpg" {
  name             = "cnpg"
  repository       = "https://cloudnative-pg.github.io/charts"
  chart            = "cloudnative-pg"
  version          = "0.29.2"
  namespace        = "cnpg-system"
  create_namespace = true
  wait             = true
  depends_on       = [helm_release.calico]
}

# The Keycloak operator, from Keycloak's own manifests for this version: its two CRDs, then
# the operator itself in the identity namespace (it watches that namespace)
locals { keycloak_version = "26.8.2" }

locals {
  # Keycloak's published manifests for this version: one CRD file per resource type (the
  # operator refuses to start if any is missing), then the operator itself
  keycloak_crd_files = [
    "keycloaks.k8s.keycloak.org-v1.yml",
    "keycloakrealmimports.k8s.keycloak.org-v1.yml",
    "keycloakoidcclients.k8s.keycloak.org-v1.yml",
    "keycloaksamlclients.k8s.keycloak.org-v1.yml",
  ]
}

data "http" "keycloak_manifest" {
  for_each = toset(concat(local.keycloak_crd_files, ["kubernetes.yml"]))
  url      = "https://raw.githubusercontent.com/keycloak/keycloak-k8s-resources/${local.keycloak_version}/kubernetes/${each.key}"
}

data "kubectl_file_documents" "keycloak_crds" {
  content = join("\n---\n", [for f in local.keycloak_crd_files : data.http.keycloak_manifest[f].response_body])
}

data "kubectl_file_documents" "keycloak_operator" {
  content = data.http.keycloak_manifest["kubernetes.yml"].response_body
}

resource "kubectl_manifest" "keycloak_crds" {
  for_each          = data.kubectl_file_documents.keycloak_crds.manifests
  yaml_body         = each.value
  server_side_apply = true
  depends_on        = [helm_release.calico]
}

resource "kubectl_manifest" "keycloak_operator" {
  for_each           = data.kubectl_file_documents.keycloak_operator.manifests
  yaml_body          = each.value
  override_namespace = kubernetes_namespace_v1.ns["identity"].metadata[0].name
  server_side_apply  = true
  wait_for_rollout   = true
  depends_on         = [kubectl_manifest.keycloak_crds]
}

# Keycloak itself: instance, realm, database (infra/helm/identity)
resource "helm_release" "identity" {
  name      = "identity"
  chart     = "${local.repo}/infra/helm/identity"
  namespace = kubernetes_namespace_v1.ns["identity"].metadata[0].name
  wait      = false
  values = [yamlencode({
    hostname = "http://localhost:${var.ports.keycloak.host_port}"
    nodePort = var.ports.keycloak.node_port
    realm    = local.realm
  })]
  depends_on = [kubectl_manifest.keycloak_operator, helm_release.cnpg]
}
