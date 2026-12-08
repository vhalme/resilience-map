# Monitoring (ADR 0019, ADR 0023 decision 3): the same pipeline as Compose, from the
# projects' own charts, configured from the same files in infra/observability. Services
# keep their Compose names (prometheus, loki, tempo, otel-collector), so the collector's
# exporters and Grafana's data sources work unchanged.

locals {
  obs = "${local.repo}/infra/observability"
  mon = var.monitoring ? 1 : 0
}

resource "helm_release" "prometheus" {
  count      = local.mon
  name       = "prometheus"
  repository = "https://prometheus-community.github.io/helm-charts"
  chart      = "prometheus"
  version    = "31.0.2"
  namespace  = kubernetes_namespace_v1.ns["monitoring"].metadata[0].name
  values = [yamlencode({
    alertmanager               = { enabled = false }
    "kube-state-metrics"       = { enabled = false }
    "prometheus-node-exporter" = { enabled = false }
    "prometheus-pushgateway"   = { enabled = false }
    configmapReload            = { prometheus = { enabled = true } }
    server = {
      fullnameOverride = "prometheus"
      # Services push metrics over OTLP through the collector (ADR 0019)
      extraFlags       = ["web.enable-lifecycle", "web.enable-otlp-receiver"]
      retention        = "15d"
      service          = { servicePort = 9090 }
      persistentVolume = { size = "2Gi" }
    }
    serverFiles = {
      # Our alert rules, as tested by promtool in `pnpm check:observability`
      "alerting_rules.yml" = yamldecode(file("${local.obs}/prometheus/rules/resmap.rules.yml"))
      "prometheus.yml" = {
        rule_files = ["/etc/config/alerting_rules.yml"]
        otlp = {
          promote_resource_attributes = ["service.name", "service.namespace", "deployment.environment.name"]
        }
        storage = { tsdb = { out_of_order_time_window = "30m" } }
      }
    }
  })]
}

resource "helm_release" "loki" {
  count      = local.mon
  name       = "loki"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "loki"
  version    = "7.7.0"
  namespace  = kubernetes_namespace_v1.ns["monitoring"].metadata[0].name
  values = [yamlencode({
    fullnameOverride = "loki"
    deploymentMode   = "SingleBinary"
    loki = {
      auth_enabled = false
      commonConfig = { replication_factor = 1 }
      storage      = { type = "filesystem" }
      schemaConfig = {
        configs = [{
          from  = "2026-01-01", store = "tsdb", object_store = "filesystem", schema = "v13",
          index = { prefix = "index_", period = "24h" }
        }]
      }
      # As in Compose: structured metadata, and audit anchors kept 90 days (ADR 0018)
      limits_config = { allow_structured_metadata = true, retention_period = "2160h" }
    }
    singleBinary = { replicas = 1, persistence = { size = "2Gi" } }
    read         = { replicas = 0 }
    write        = { replicas = 0 }
    backend      = { replicas = 0 }
    chunksCache  = { enabled = false }
    resultsCache = { enabled = false }
    gateway      = { enabled = false }
    lokiCanary   = { enabled = false }
    test         = { enabled = false }
    minio        = { enabled = false }
  })]
}

resource "helm_release" "tempo" {
  count      = local.mon
  name       = "tempo"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "tempo"
  version    = "1.24.4"
  namespace  = kubernetes_namespace_v1.ns["monitoring"].metadata[0].name
  values = [yamlencode({
    fullnameOverride = "tempo"
    tempo = {
      receivers = { otlp = { protocols = { grpc = { endpoint = "0.0.0.0:4317" } } } }
    }
  })]
}

# The collector, with the Compose configuration as it is: redaction included (ADR 0019, 2)
resource "helm_release" "otel_collector" {
  count      = local.mon
  name       = "otel-collector"
  repository = "https://open-telemetry.github.io/opentelemetry-helm-charts"
  chart      = "opentelemetry-collector"
  version    = "0.184.3"
  namespace  = kubernetes_namespace_v1.ns["monitoring"].metadata[0].name
  values = [yamlencode({
    fullnameOverride = "otel-collector"
    mode             = "deployment"
    image            = { repository = "otel/opentelemetry-collector-contrib", tag = "0.166.0" }
    config           = yamldecode(file("${local.obs}/otel-collector.yaml"))
  })]
  depends_on = [helm_release.prometheus, helm_release.loki, helm_release.tempo]
}

resource "helm_release" "grafana" {
  count      = local.mon
  name       = "grafana"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "grafana"
  version    = "10.5.15"
  namespace  = kubernetes_namespace_v1.ns["monitoring"].metadata[0].name
  values = [yamlencode({
    service = { type = "NodePort", nodePort = var.ports.grafana.node_port, port = 3000 }
    "grafana.ini" = {
      "auth.anonymous" = { enabled = true, org_role = "Viewer" }
      analytics        = { reporting_enabled = false }
    }
    datasources = {
      "datasources.yaml" = yamldecode(file("${local.obs}/grafana/provisioning/datasources/datasources.yaml"))
    }
    dashboardProviders = {
      "dashboardproviders.yaml" = {
        apiVersion = 1
        providers  = [{ name = "resmap", folder = "Resilience Map", type = "file", options = { path = "/var/lib/grafana/dashboards/resmap" } }]
      }
    }
    dashboards = {
      resmap = { "resmap-api" = { json = file("${local.obs}/grafana/dashboards/resmap-api.json") } }
    }
  })]
}
