{{- define "picoalias.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "picoalias.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "picoalias.labels" -}}
{{ include "picoalias.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "picoalias.secretName" -}}
{{- .Values.secret.existingSecret | default (include "picoalias.fullname" .) -}}
{{- end -}}

{{/* The app role's URL, which CloudNativePG generates as <cluster>-app. */}}
{{- define "picoalias.cnpgName" -}}
{{- printf "%s-db" (include "picoalias.fullname" .) -}}
{{- end -}}

{{/* The console's own origin, which the OIDC redirect URIs are built from. */}}
{{- define "picoalias.consoleOrigin" -}}
{{- printf "https://%s" .Values.hosts.console -}}
{{- end -}}

{{/* Every refusal in one place, rendered by the Deployment. */}}
{{- define "picoalias.validate" -}}
{{- $v := .Values -}}
{{- if not $v.hosts.console -}}{{- fail "hosts.console is required (the customer console's host, e.g. console.example.com)" -}}{{- end -}}
{{- if not $v.hosts.staff -}}{{- fail "hosts.staff is required (the staff console's own host, e.g. admin.example.com)" -}}{{- end -}}
{{- if not $v.zone.name -}}{{- fail "zone.name is required (PICOALIAS_ZONE, absolute, e.g. edgedns.example.)" -}}{{- end -}}
{{- if not $v.zone.primaryNS -}}{{- fail "zone.primaryNS is required (PICOALIAS_SOA_PRIMARY_NS)" -}}{{- end -}}
{{- if not $v.zone.hostmaster -}}{{- fail "zone.hostmaster is required (PICOALIAS_SOA_HOSTMASTER)" -}}{{- end -}}
{{- if not $v.zone.nsNames -}}{{- fail "zone.nsNames is required (PICOALIAS_NS_NAMES): the nameservers published for the zone" -}}{{- end -}}
{{- if not $v.oidc.issuer -}}{{- fail "oidc.issuer is required (PICOALIAS_OIDC_ISSUER)" -}}{{- end -}}
{{- if not $v.oidc.clientID -}}{{- fail "oidc.clientID is required (PICOALIAS_OIDC_CLIENT_ID)" -}}{{- end -}}
{{- if not $v.oidc.staffIssuer -}}{{- fail "oidc.staffIssuer is required (PICOALIAS_STAFF_OIDC_ISSUER)" -}}{{- end -}}
{{- if not $v.oidc.staffClientID -}}{{- fail "oidc.staffClientID is required (PICOALIAS_STAFF_OIDC_CLIENT_ID)" -}}{{- end -}}
{{- if and $v.ingress.enabled (not $v.trustedProxyCIDRs) -}}{{- fail "trustedProxyCIDRs is required behind the ingress: the pod range of the ingress controller (PICOALIAS_TRUSTED_PROXY_CIDRS)" -}}{{- end -}}
{{- if $v.database.cnpg.enabled -}}
{{- if not (.Capabilities.APIVersions.Has "postgresql.cnpg.io/v1") -}}
{{- fail "database.cnpg.enabled needs the CloudNativePG operator (CRD postgresql.cnpg.io/v1), see https://cloudnative-pg.io/documentation/current/installation_upgrade/" -}}
{{- end -}}
{{- else if not $v.database.existingSecret -}}
{{- fail "database needs database.existingSecret (a Secret holding the connection URL) or database.cnpg.enabled" -}}
{{- end -}}
{{- if not $v.secret.existingSecret -}}
{{- $keys := list "PICOALIAS_OIDC_CLIENT_SECRET" "PICOALIAS_STAFF_OIDC_CLIENT_SECRET" -}}
{{- if $v.mail.smtpAddr -}}{{- $keys = concat $keys (list "PICOALIAS_MAIL_SMTP_USER" "PICOALIAS_MAIL_SMTP_PASSWORD") -}}{{- end -}}
{{- range $keys -}}
{{- if not (index $v.secret.values .) -}}
{{- fail (printf "secret.values.%s is required without secret.existingSecret" .) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
