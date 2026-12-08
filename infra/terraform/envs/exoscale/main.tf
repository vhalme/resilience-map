# The cluster (SKS) and its nodes. SKS runs Calico by default, which enforces our
# NetworkPolicies, so unlike kind nothing installs a network plugin here. The platform
# layer (CloudNativePG, Keycloak, monitoring, namespaces, secrets) and our chart are the
# same as on kind; envs/kind/README.md says how they differ.

resource "exoscale_sks_cluster" "resmap" {
  zone          = var.zone
  name          = "resmap"
  description   = "Resilience Map (ADR 0023)"
  service_level = "pro"
  auto_upgrade  = true
  exoscale_csi  = true
}

resource "exoscale_anti_affinity_group" "nodes" {
  name        = "resmap-nodes"
  description = "Spread nodes over hosts: one host failing takes one node"
}

resource "exoscale_security_group" "nodes" {
  name        = "resmap-nodes"
  description = "SKS worker nodes"
}

# What SKS needs between its nodes: the kubelet, and Calico's VXLAN
resource "exoscale_security_group_rule" "kubelet" {
  security_group_id      = exoscale_security_group.nodes.id
  description            = "Kubelet, between nodes"
  type                   = "INGRESS"
  protocol               = "TCP"
  start_port             = 10250
  end_port               = 10250
  user_security_group_id = exoscale_security_group.nodes.id
}

resource "exoscale_security_group_rule" "calico_vxlan" {
  security_group_id      = exoscale_security_group.nodes.id
  description            = "Calico VXLAN, between nodes"
  type                   = "INGRESS"
  protocol               = "UDP"
  start_port             = 4789
  end_port               = 4789
  user_security_group_id = exoscale_security_group.nodes.id
}

# No public NodePorts (unlike kind's localhost ports): public traffic comes through a load
# balancer in front of an Ingress or Gateway with TLS (ADR 0023, decision 1 revised)

resource "exoscale_sks_nodepool" "nodes" {
  zone                    = var.zone
  cluster_id              = exoscale_sks_cluster.resmap.id
  name                    = "resmap"
  instance_type           = var.node_type
  size                    = var.node_count
  disk_size               = 50
  anti_affinity_group_ids = [exoscale_anti_affinity_group.nodes.id]
  security_group_ids      = [exoscale_security_group.nodes.id]
}

# Administrator credentials, written next to this file (git-ignored), valid for a day
resource "exoscale_sks_kubeconfig" "admin" {
  zone        = var.zone
  cluster_id  = exoscale_sks_cluster.resmap.id
  user        = "kubernetes-admin"
  groups      = ["system:masters"]
  ttl_seconds = 86400
}

resource "local_sensitive_file" "kubeconfig" {
  filename        = "${path.module}/kubeconfig"
  content         = exoscale_sks_kubeconfig.admin.kubeconfig
  file_permission = "0600"
}
