"""Builds infra/observability/grafana/dashboards/resmap-api.json (ADR 0019).

The dashboard is generated so its queries are readable here and reviewable in a diff;
run `python3 scripts/build-dashboard.py` after changing it.
"""
import json
import pathlib
import sys

API = 'service_name="resmap-api"'
REQ = f"resmap_http_request_duration_seconds_count{{{API}}}"
PROM = {"type": "prometheus", "uid": "prometheus"}
LOKI = {"type": "loki", "uid": "loki"}


def panel(pid, title, kind, x, y, w, h, targets, unit=None, description="", **extra):
    p = {
        "id": pid,
        "title": title,
        "description": description,
        "type": kind,
        "gridPos": {"x": x, "y": y, "w": w, "h": h},
        "datasource": targets[0].get("datasource", PROM) if targets else PROM,
        "targets": targets,
        "fieldConfig": {"defaults": {}, "overrides": []},
        "options": {},
    }
    if unit:
        p["fieldConfig"]["defaults"]["unit"] = unit
    for k, v in extra.items():
        if k == "defaults":
            p["fieldConfig"]["defaults"].update(v)
        else:
            p[k] = v
    return p


def q(expr, legend="", ref="A", instant=False, fmt=None):
    t = {"refId": ref, "datasource": PROM, "expr": expr, "legendFormat": legend}
    if instant:
        t["instant"] = True
        t["range"] = False
    if fmt:
        t["format"] = fmt
    return t


def thresholds(*steps):
    return {"thresholds": {"mode": "absolute", "steps": [
        {"color": c, "value": v} for v, c in steps]}}


panels = [
    panel(1, "API", "stat", 0, 0, 4, 4,
          # Pushed series get no staleness marker; look at the last minute only, so "Down" shows
          # within a minute rather than after the 5-minute lookback.
          [q(f"max(last_over_time(resmap_up{{{API}}}[1m])) or vector(0)", instant=True)],
          description="Heartbeat from the API process (alert ApiDown when it stops).",
          defaults={"mappings": [{"type": "value", "options": {
              "0": {"text": "Down", "color": "red"}, "1": {"text": "Up", "color": "green"}}}],
              **thresholds((None, "red"), (1, "green"))},
          options={"colorMode": "background", "graphMode": "none", "textMode": "value"}),
    panel(2, "Server errors", "stat", 4, 0, 4, 4,
          [q(f'100 * (sum(rate({REQ[:-1]}, http_response_status_code=~"5.."}}[5m])) or vector(0))'
             f" / clamp_min(sum(rate({REQ}[5m])), 1e-9)", instant=True)],
          unit="percent", description="Share of requests answered 5xx, last 5 minutes.",
          defaults={"decimals": 1, **thresholds((None, "green"), (1, "orange"), (5, "red"))},
          options={"colorMode": "value", "graphMode": "none"}),
    panel(3, "Audit anchor age", "stat", 8, 0, 4, 4,
          [q(f"time() - max(last_over_time(resmap_audit_anchor_last_success_seconds{{{API}}}[10m]))",
             instant=True)],
          unit="s", description="Time since chain heads were last written to the log stream "
          "(ADR 0018). Alert AuditAnchorsMissing above 15 minutes.",
          defaults=thresholds((None, "green"), (600, "orange"), (900, "red")),
          options={"colorMode": "value", "graphMode": "none"}),
    panel(4, "Newest data received, days ago", "stat", 12, 0, 6, 4,
          [q("(time() - max by (source) (resmap_data_latest_received_seconds)) / 86400", "{{source}}",
             instant=True),
           q("(time() - max(resmap_platform_latest_received_seconds)) / 86400",
             "platform readings (synthetic)", ref="B", instant=True)],
          unit="d", description="Age of the newest observation per source, and of the newest "
          "platform inventory reading. Alerts: TradeDataStale (Comext, 45 days), "
          "PlatformReadingsStale (8 days).",
          defaults={"decimals": 0, **thresholds((None, "green"), (35, "orange"), (45, "red"))},
          options={"colorMode": "value", "graphMode": "none", "textMode": "value_and_name"}),
    panel(5, "Aggregators", "stat", 18, 0, 6, 4,
          [q(f'max(last_over_time(resmap_up{{service_name="aggregator-{p}"}}[1m])) or vector(0)',
             p.upper(), ref=p.upper(), instant=True) for p in ("a", "b")],
          description="Heartbeats of aggregators A and B (alert AggregatorDown).",
          defaults={"mappings": [{"type": "value", "options": {
              "0": {"text": "Down", "color": "red"}, "1": {"text": "Up", "color": "green"}}}],
              **thresholds((None, "red"), (1, "green"))},
          options={"colorMode": "background", "graphMode": "none", "textMode": "value_and_name"}),
    panel(6, "Requests per second, by route", "timeseries", 0, 4, 12, 8,
          [q(f"sum by (http_route) (rate({REQ}[$__rate_interval]))", "{{http_route}}")],
          unit="reqps"),
    panel(7, "Latency p95, by route", "timeseries", 12, 4, 12, 8,
          [q("histogram_quantile(0.95, sum by (le, http_route) (rate("
             f"resmap_http_request_duration_seconds_bucket{{{API}}}[$__rate_interval])))",
             "{{http_route}}")],
          unit="s"),
    panel(8, "Responses by status", "timeseries", 0, 12, 8, 7,
          [q(f"sum by (http_response_status_code) (rate({REQ}[$__rate_interval]))",
             "{{http_response_status_code}}")],
          unit="reqps"),
    panel(9, "Scenario runs per hour, by tenant", "timeseries", 8, 12, 8, 7,
          [q("sum by (tenant) (increase(resmap_scenario_runs_total[1h]))", "{{tenant}}")],
          defaults={"decimals": 0}),
    panel(10, "Logins per hour", "timeseries", 16, 12, 8, 7,
          [q("sum by (result) (increase(resmap_auth_logins_total[1h]))", "{{result}}")],
          defaults={"decimals": 0}),
    panel(11, "Alerts firing or pending", "table", 0, 19, 24, 5,
          [q('ALERTS{alertstate=~"firing|pending"}', instant=True, fmt="table")],
          description="Prometheus alert rules from infra/observability/prometheus/rules.",
          transformations=[{"id": "organize", "options": {
              "excludeByName": {"Time": True, "Value": True, "__name__": True},
              "indexByName": {"alertname": 0, "alertstate": 1, "severity": 2}}}]),
    # Aggregation (SPEC C4, PROTOCOL.md): counts by outcome only, never who answered
    panel(13, "Submissions per hour, by aggregator and outcome", "timeseries", 0, 24, 12, 8,
          [q("sum by (service_name, outcome) (increase(resmap_aggregator_submissions_total[1h]))",
             "{{service_name}} {{outcome}}")],
          description="accepted, or the PROTOCOL.md 5.4 code it was rejected with.",
          defaults={"decimals": 0}),
    panel(14, "Combinations, by status", "timeseries", 12, 24, 12, 8,
          [q("sum by (status) (increase(resmap_aggregation_combined_total[1h]))", "{{status}}")],
          description="PROTOCOL.md 6 in the API. inconsistent = A and B counted different "
          "contributors (alert AggregationNotCombined).",
          defaults={"decimals": 0}),
    panel(15, "Last poll reached the API", "stat", 0, 32, 8, 4,
          [q("time() - max by (service_name) (resmap_aggregator_poll_last_success_seconds)",
             "{{service_name}}", instant=True)],
          unit="s", description="Seconds since each aggregator last reached the API "
          "(alert AggregatorCannotReachApi above 5 minutes).",
          defaults=thresholds((None, "green"), (60, "orange"), (300, "red")),
          options={"colorMode": "value", "graphMode": "none", "textMode": "value_and_name"}),
    panel(16, "Results, by aggregator", "stat", 8, 32, 8, 4,
          [q("sum by (service_name, event) (increase(resmap_aggregator_results_total[24h]))",
             "{{service_name}} {{event}}", instant=True)],
          description="Last 24 hours: computed, posted, refused by the API.",
          defaults={"decimals": 0},
          options={"colorMode": "none", "graphMode": "none", "textMode": "value_and_name"}),
    panel(17, "Enrolments at B", "stat", 16, 32, 8, 4,
          [q("sum by (outcome) (increase(resmap_aggregator_enrolments_total[24h]))",
             "{{outcome}}", instant=True)],
          description="Last 24 hours: owners certified, attempts refused (PROTOCOL.md 5.3).",
          defaults={"decimals": 0},
          options={"colorMode": "none", "graphMode": "none", "textMode": "value_and_name"}),
    panel(12, "API logs", "logs", 0, 36, 24, 10,
          [{"refId": "A", "datasource": LOKI, "expr": '{service_name="resmap-api"}'}],
          description="Click a trace id to open the trace in Tempo.",
          options={"showTime": True, "wrapLogMessage": True, "sortOrder": "Descending"}),
]

dashboard = {
    "uid": "resmap-api",
    "title": "Resilience Map: API",
    "description": "Requests, errors, latency, scenario runs, logins, audit anchors, data "
                   "freshness and the aggregators (SPEC C5, ADR 0019). Generated by "
                   "scripts/build-dashboard.py.",
    "tags": ["resmap"],
    "schemaVersion": 41,
    "version": 1,
    "editable": False,
    "time": {"from": "now-1h", "to": "now"},
    "refresh": "30s",
    "panels": panels,
}
out = pathlib.Path(__file__).resolve().parent.parent / "infra/observability/grafana/dashboards/resmap-api.json"
text = json.dumps(dashboard, indent=2) + "\n"
if "--check" in sys.argv:
    if out.read_text() != text:
        sys.exit(f"{out} is out of date: run python3 scripts/build-dashboard.py")
    print("dashboard up to date")
else:
    out.write_text(text)
    print(f"wrote {out}")
