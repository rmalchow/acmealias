{{- define "acmealias.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "acmealias.siteName" -}}
{{- printf "%s-site" (include "acmealias.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "acmealias.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "acmealias.labels" -}}
{{ include "acmealias.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "acmealias.siteLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}-site
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.site.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "acmealias.secretName" -}}
{{- .Values.secret.existingSecret | default (include "acmealias.fullname" .) -}}
{{- end -}}

{{/* The app role's URL, which CloudNativePG generates as <cluster>-app. */}}
{{- define "acmealias.cnpgName" -}}
{{- printf "%s-db" (include "acmealias.fullname" .) -}}
{{- end -}}

{{/* The console's own origin, which the redirects and the marketing site's default are built from. */}}
{{- define "acmealias.consoleOrigin" -}}
{{- printf "https://%s" .Values.hosts.console -}}
{{- end -}}

{{/* Every refusal in one place, rendered by the Deployment. */}}
{{- define "acmealias.validate" -}}
{{- $v := .Values -}}
{{- if not $v.hosts.console -}}{{- fail "hosts.console is required (the customer console's host, e.g. console.example.com)" -}}{{- end -}}
{{- if not $v.hosts.staff -}}{{- fail "hosts.staff is required (the staff console's own host, e.g. admin.example.com)" -}}{{- end -}}
{{- if and $v.site.enabled (not $v.hosts.www) -}}{{- fail "hosts.www is required while site.enabled (the marketing site's host), or set site.enabled to false" -}}{{- end -}}
{{- if not $v.zone.name -}}{{- fail "zone.name is required (ACME_ZONE, absolute, e.g. edgedns.example.)" -}}{{- end -}}
{{- if not $v.zone.primaryNS -}}{{- fail "zone.primaryNS is required (ACME_SOA_PRIMARY_NS)" -}}{{- end -}}
{{- if not $v.zone.hostmaster -}}{{- fail "zone.hostmaster is required (ACME_SOA_HOSTMASTER)" -}}{{- end -}}
{{- if not $v.zone.nsNames -}}{{- fail "zone.nsNames is required (ACME_NS_NAMES): the nameservers published for the zone" -}}{{- end -}}
{{- if not $v.oidc.issuer -}}{{- fail "oidc.issuer is required (ACME_OIDC_ISSUER)" -}}{{- end -}}
{{- if not $v.oidc.clientID -}}{{- fail "oidc.clientID is required (ACME_OIDC_CLIENT_ID)" -}}{{- end -}}
{{- if not $v.oidc.staffIssuer -}}{{- fail "oidc.staffIssuer is required (ACME_STAFF_OIDC_ISSUER)" -}}{{- end -}}
{{- if not $v.oidc.staffClientID -}}{{- fail "oidc.staffClientID is required (ACME_STAFF_OIDC_CLIENT_ID)" -}}{{- end -}}
{{- if and $v.ingress.enabled (not $v.trustedProxyCIDRs) -}}{{- fail "trustedProxyCIDRs is required behind the ingress: the pod range of the ingress controller (ACME_TRUSTED_PROXY_CIDRS)" -}}{{- end -}}
{{- if $v.database.cnpg.enabled -}}
{{- if not (.Capabilities.APIVersions.Has "postgresql.cnpg.io/v1") -}}
{{- fail "database.cnpg.enabled needs the CloudNativePG operator (CRD postgresql.cnpg.io/v1), see https://cloudnative-pg.io/documentation/current/installation_upgrade/" -}}
{{- end -}}
{{- else if not $v.database.existingSecret -}}
{{- fail "database needs database.existingSecret (a Secret holding the connection URL) or database.cnpg.enabled" -}}
{{- end -}}
{{- if not $v.secret.existingSecret -}}
{{- $keys := list "ACME_OIDC_CLIENT_SECRET" "ACME_STAFF_OIDC_CLIENT_SECRET" -}}
{{- if $v.mail.smtpAddr -}}{{- $keys = concat $keys (list "ACME_MAIL_SMTP_USER" "ACME_MAIL_SMTP_PASSWORD") -}}{{- end -}}
{{- range $keys -}}
{{- if not (index $v.secret.values .) -}}
{{- fail (printf "secret.values.%s is required without secret.existingSecret" .) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
