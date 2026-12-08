variable "cluster_name" {
  type    = string
  default = "resmap"
}

# NodePorts (the chart's values) and the localhost ports they appear on
variable "ports" {
  type = map(object({ node_port = number, host_port = number }))
  default = {
    web         = { node_port = 30090, host_port = 8090 }
    api         = { node_port = 30100, host_port = 8100 }
    keycloak    = { node_port = 30190, host_port = 8190 }
    aggregatorA = { node_port = 30201, host_port = 8201 }
    aggregatorB = { node_port = 30202, host_port = 8202 }
    platform    = { node_port = 30400, host_port = 8400 }
    grafana     = { node_port = 30300, host_port = 8300 }
  }
}

variable "monitoring" {
  description = "Install Prometheus, Loki, Tempo, Grafana and the collector"
  type        = bool
  default     = true
}

# Secrets, from the repository's .env (`pnpm keys:dev`) through TF_VAR_*: see the README.
# Terraform keeps them in its local state, which is why that state is never committed.
variable "tenant_signing_keys" {
  type      = string
  sensitive = true
}
variable "aggregator_list" { type = string }
variable "government_public_keys" { type = string }
variable "aggregator_a_hpke_private" {
  type      = string
  sensitive = true
}
variable "aggregator_a_sign_seed" {
  type      = string
  sensitive = true
}
variable "aggregator_a_peer_private" {
  type      = string
  sensitive = true
}
variable "aggregator_b_hpke_private" {
  type      = string
  sensitive = true
}
variable "aggregator_b_sign_seed" {
  type      = string
  sensitive = true
}
variable "aggregator_b_peer_private" {
  type      = string
  sensitive = true
}
variable "certification_seed" {
  type      = string
  sensitive = true
}
variable "platform_api_key" {
  type      = string
  sensitive = true
}
