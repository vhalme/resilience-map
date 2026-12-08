output "endpoint" {
  value = exoscale_sks_cluster.resmap.endpoint
}

output "kubeconfig_path" {
  value = local_sensitive_file.kubeconfig.filename
}
