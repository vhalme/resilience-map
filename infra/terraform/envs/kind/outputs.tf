output "addresses" {
  description = "Where to reach the services on this machine"
  value = {
    web      = "http://localhost:${var.ports.web.host_port}"
    api      = "http://localhost:${var.ports.api.host_port}"
    keycloak = "http://localhost:${var.ports.keycloak.host_port}"
    grafana  = "http://localhost:${var.ports.grafana.host_port}"
  }
}

output "kubeconfig" {
  description = "kubectl --kubeconfig <(terraform output -raw kubeconfig) ..."
  value       = kind_cluster.resmap.kubeconfig
  sensitive   = true
}
