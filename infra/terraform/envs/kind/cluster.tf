# A local Kubernetes cluster in Docker (kind), one node.
#
# - The default network plugin is switched off: it ignores NetworkPolicies, and the
#   separation between operators rests on them (ADR 0023 decision 2). Calico replaces it.
# - Each public service is a NodePort mapped to a port on this machine's localhost
#   (ADR 0023 revised): web 8090, API 8100, Keycloak 8190, aggregators 8201 / 8202,
#   platform 8400, Grafana 8300. They do not clash with Compose's ports.
resource "kind_cluster" "resmap" {
  name = var.cluster_name
  # No network plugin yet: the node becomes Ready only once Calico runs
  wait_for_ready = false
  # Its own kubeconfig file, so your ~/.kube/config is left alone (git-ignored)
  kubeconfig_path = abspath("${path.module}/kubeconfig")

  kind_config {
    kind        = "Cluster"
    api_version = "kind.x-k8s.io/v1alpha4"

    networking {
      disable_default_cni = true
      pod_subnet          = "192.168.0.0/16"
    }

    node {
      role = "control-plane"
      dynamic "extra_port_mappings" {
        for_each = var.ports
        content {
          container_port = extra_port_mappings.value.node_port
          host_port      = extra_port_mappings.value.host_port
          listen_address = "127.0.0.1"
        }
      }
    }
  }
}
