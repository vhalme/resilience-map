# One namespace per operator (ADR 0023 decision 2), plus identity and monitoring, and the
# secrets our chart expects in them (decision 4). Values come from variables (the .env).

locals {
  namespaces = {
    api         = "resmap-api"
    aggregatorA = "resmap-aggregator-a"
    aggregatorB = "resmap-aggregator-b"
    platform    = "resmap-platform"
    identity    = "resmap-identity"
    monitoring  = "resmap-monitoring"
  }
}

resource "kubernetes_namespace_v1" "ns" {
  for_each = local.namespaces
  metadata {
    name   = each.value
    labels = { "app.kubernetes.io/part-of" = "resmap" }
  }
  depends_on = [helm_release.calico]
}

# The API's own login role (created by its migrations) gets a fresh random password
resource "random_password" "api_db" {
  length  = 32
  special = false
}

resource "kubernetes_secret_v1" "api" {
  metadata {
    name      = "api-secrets"
    namespace = kubernetes_namespace_v1.ns["api"].metadata[0].name
  }
  data = {
    APP_DB_PASSWORD     = random_password.api_db.result
    OIDC_CLIENT_SECRET  = local.client_secret["resmap-web"]
    TENANT_SIGNING_KEYS = var.tenant_signing_keys
    AGGREGATOR_LIST     = var.aggregator_list
  }
}

resource "kubernetes_secret_v1" "aggregator_a" {
  metadata {
    name      = "aggregator-keys"
    namespace = kubernetes_namespace_v1.ns["aggregatorA"].metadata[0].name
  }
  data = {
    AGGREGATOR_LIST            = var.aggregator_list
    GOVERNMENT_PUBLIC_KEYS     = var.government_public_keys
    AGGREGATOR_A_HPKE_PRIVATE  = var.aggregator_a_hpke_private
    AGGREGATOR_A_SIGN_SEED     = var.aggregator_a_sign_seed
    AGGREGATOR_A_PEER_PRIVATE  = var.aggregator_a_peer_private
    AGGREGATOR_A_CLIENT_SECRET = local.client_secret["aggregator-a"]
  }
}

# B also holds the certification key (ADR 0020 decision 3); A never does
resource "kubernetes_secret_v1" "aggregator_b" {
  metadata {
    name      = "aggregator-keys"
    namespace = kubernetes_namespace_v1.ns["aggregatorB"].metadata[0].name
  }
  data = {
    AGGREGATOR_LIST            = var.aggregator_list
    GOVERNMENT_PUBLIC_KEYS     = var.government_public_keys
    AGGREGATOR_B_HPKE_PRIVATE  = var.aggregator_b_hpke_private
    AGGREGATOR_B_SIGN_SEED     = var.aggregator_b_sign_seed
    AGGREGATOR_B_PEER_PRIVATE  = var.aggregator_b_peer_private
    AGGREGATOR_B_CLIENT_SECRET = local.client_secret["aggregator-b"]
    CERTIFICATION_SEED         = var.certification_seed
  }
}

resource "kubernetes_secret_v1" "platform" {
  metadata {
    name      = "platform-secrets"
    namespace = kubernetes_namespace_v1.ns["platform"].metadata[0].name
  }
  data = { PLATFORM_API_KEY = var.platform_api_key }
}
