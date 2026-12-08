# Providers, pinned (ADR 0023). Works with Terraform >= 1.6 and with OpenTofu (decision 8).
terraform {
  required_version = ">= 1.6"
  required_providers {
    kind       = { source = "tehcyx/kind", version = "0.13.0" }
    helm       = { source = "hashicorp/helm", version = "3.3.0" }
    kubernetes = { source = "hashicorp/kubernetes", version = "3.6.0" }
    kubectl    = { source = "alekc/kubectl", version = "3.0.3" }
    random     = { source = "hashicorp/random", version = "3.9.1" }
    http       = { source = "hashicorp/http", version = "3.6.3" }
  }
  # State stays on this machine: it holds the secrets below (decision 4). Never commit it.
  backend "local" {}
}

locals {
  cluster = {
    host                   = kind_cluster.resmap.endpoint
    client_certificate     = kind_cluster.resmap.client_certificate
    client_key             = kind_cluster.resmap.client_key
    cluster_ca_certificate = kind_cluster.resmap.cluster_ca_certificate
  }
}

provider "kubernetes" {
  host                   = local.cluster.host
  client_certificate     = local.cluster.client_certificate
  client_key             = local.cluster.client_key
  cluster_ca_certificate = local.cluster.cluster_ca_certificate
}

provider "helm" {
  kubernetes = local.cluster
}

provider "kubectl" {
  host                   = local.cluster.host
  client_certificate     = local.cluster.client_certificate
  client_key             = local.cluster.client_key
  cluster_ca_certificate = local.cluster.cluster_ca_certificate
  load_config_file       = false
}
