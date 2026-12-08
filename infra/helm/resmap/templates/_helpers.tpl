{{/* An image of ours: <prefix><name>:<tag> */}}
{{- define "resmap.image" -}}
image: {{ printf "%s%s:%s" .root.Values.image.prefix .name .root.Values.image.tag | quote }}
imagePullPolicy: {{ .root.Values.image.pullPolicy }}
{{- end }}

{{- define "resmap.labels" -}}
app.kubernetes.io/part-of: resmap
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/* Every container of ours: not root, no privilege escalation, no extra capabilities */}}
{{- define "resmap.securityContext" -}}
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  allowPrivilegeEscalation: false
  capabilities: { drop: [ALL] }
  seccompProfile: { type: RuntimeDefault }
{{- end }}

{{- define "resmap.otel" -}}
- name: OTEL_EXPORTER_OTLP_ENDPOINT
  value: {{ .Values.internal.otel | quote }}
{{- end }}
