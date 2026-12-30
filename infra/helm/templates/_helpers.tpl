{{/*
SPDX-License-Identifier: AGPL-3.0-or-later

Shared parts of every workload. Each takes a dict with `root` (the chart's
context) and, where it applies, `component`.
*/}}

{{- define "tps.labels" -}}
app.kubernetes.io/name: tps
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: tps-{{ .root.Chart.Version }}
{{- end }}

{{- define "tps.selector" -}}
app.kubernetes.io/name: tps
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{- define "tps.image" -}}
{{ .repository }}@{{ .digest }}
{{- end }}

{{/* The browser-facing origin of a host, as the edge serves it. */}}
{{- define "tps.origin" -}}
https://{{ .host }}{{ if ne (int .root.Values.edge.httpsPort) 443 }}:{{ .root.Values.edge.httpsPort }}{{ end }}
{{- end }}

{{/*
Forms on other websites (ADR 0035): "true" while hosts.embed is set, else
nothing. A browser keeps the apps' cookies apart from an embed only when its
host is on a domain of its own. The API makes the whole check
(apps/api/src/auth/hosts.ts); this refuses the common mistake, a host under
an app's own or under the same parent, before anything is installed.
*/}}
{{- define "tps.embeds" -}}
{{- $embed := lower (default "" .Values.hosts.embed) -}}
{{- if $embed -}}
{{- range $app := list .Values.hosts.console .Values.hosts.portal -}}
{{- $parent := regexReplaceAll "^[^.]+\\." (lower $app) "" -}}
{{- if or (eq $embed (lower $app)) (hasSuffix (printf ".%s" (lower $app)) $embed) (eq $embed $parent) (and (contains "." $parent) (hasSuffix (printf ".%s" $parent) $embed)) -}}
{{- fail (printf "hosts.embed must be on a different domain from %s, such as forms.example.net beside grants.example.org." $app) -}}
{{- end -}}
{{- end -}}
true
{{- end -}}
{{- end }}

{{/*
The pod's own settings: a service account with no token and no RBAC
bindings, no service links, and the restricted Pod Security profile as uid
and gid 1000, the release images' node user. Secret files are group 1000.
*/}}
{{- define "tps.pod" -}}
serviceAccountName: {{ .component }}
automountServiceAccountToken: false
enableServiceLinks: false
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  runAsGroup: 1000
  fsGroup: 1000
  seccompProfile:
    type: RuntimeDefault
{{- with .root.Values.imagePullSecrets }}
imagePullSecrets:
  {{- range . }}
  - name: {{ . }}
  {{- end }}
{{- end }}
{{- end }}

{{- define "tps.container" -}}
imagePullPolicy: IfNotPresent
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: [ALL]
{{- end }}

{{/* The one writable folder, and the ServiceAccount every workload gets. */}}
{{- define "tps.tmpVolume" -}}
- name: tmp
  emptyDir:
    sizeLimit: 64Mi
{{- end }}

{{- define "tps.serviceAccount" -}}
apiVersion: v1
kind: ServiceAccount
metadata:
  name: {{ .component }}
  labels:
    {{- include "tps.labels" . | nindent 4 }}
automountServiceAccountToken: false
{{- end }}

{{/*
The pod's secrets, as files under /run/secrets readable by group 1000 alone
(mode 0440). `files` maps each file name to its key under .Values.secrets;
each Secret holds its value under `value`. `authVersions`, for the API alone,
maps a later key version of the auth secret to its Secret's name.
*/}}
{{- define "tps.secretsVolume" -}}
- name: secrets
  projected:
    defaultMode: 288
    sources:
      {{- range $file, $key := .files }}
      - secret:
          name: {{ index $.root.Values.secrets $key }}
          items:
            - key: value
              path: {{ $file }}
      {{- end }}
      {{- range $version, $secret := .authVersions }}
      - secret:
          name: {{ $secret }}
          items:
            - key: value
              path: auth_secret_{{ $version }}
      {{- end }}
{{- end }}

{{/* The auth secret's key version that seals new values, which must be one the API is given. */}}
{{- define "tps.authCurrent" -}}
{{- $current := .Values.authRotation.current | int | toString -}}
{{- $held := keys .Values.authRotation.versions -}}
{{- if .Values.secrets.authSecret }}{{ $held = append $held "1" }}{{ end -}}
{{- if not (has $current $held) -}}
{{- fail (printf "authRotation.current is %s, which names no key version of the auth secret that is set." $current) -}}
{{- end -}}
{{ $current }}
{{- end }}

{{/* CA certificates, which are not secret: the database's, and any extra ones. */}}
{{- define "tps.caVolume" -}}
- name: ca
  projected:
    defaultMode: 292
    sources:
      - configMap:
          name: {{ .root.Values.database.ca.configMap }}
          items:
            - key: {{ .root.Values.database.ca.key }}
              path: database.crt
      {{- with .root.Values.extraCaCertificates }}
      {{- if .configMap }}
      - configMap:
          name: {{ .configMap }}
          items:
            - key: {{ .key }}
              path: extra.crt
      {{- end }}
      {{- end }}
{{- end }}

{{- define "tps.mounts" -}}
- name: tmp
  mountPath: /tmp
- name: secrets
  mountPath: /run/secrets
  readOnly: true
- name: ca
  mountPath: /etc/tps/ca
  readOnly: true
{{- end }}

{{/* Every connection uses TLS (S11-28): in Kubernetes the database is never on loopback. */}}
{{- define "tps.databaseEnv" -}}
- name: TPS_DB_HOST
  value: {{ .Values.database.host | quote }}
- name: TPS_DB_PORT
  value: {{ .Values.database.port | quote }}
- name: TPS_DB_NAME
  value: {{ .Values.database.name | quote }}
- name: TPS_DB_TLS
  value: verify-full
- name: TPS_DB_TLS_CA_FILE
  value: /etc/tps/ca/database.crt
{{- if .Values.extraCaCertificates.configMap }}
- name: NODE_EXTRA_CA_CERTS
  value: /etc/tps/ca/extra.crt
{{- end }}
{{- end }}

{{/* Storage, mail and clamd, for the API and the worker. */}}
{{- define "tps.servicesEnv" -}}
- name: TPS_STORAGE_ENDPOINT
  value: {{ .Values.storage.endpoint | quote }}
- name: TPS_STORAGE_REGION
  value: {{ .Values.storage.region | quote }}
- name: TPS_STORAGE_BUCKET
  value: {{ .Values.storage.bucket | quote }}
- name: TPS_STORAGE_WRITE_ACCESS_KEY_ID
  value: {{ .Values.storage.accessKeyIds.write | quote }}
- name: TPS_STORAGE_WRITE_SECRET_ACCESS_KEY_FILE
  value: /run/secrets/storage_write_secret_key
- name: TPS_STORAGE_READ_ACCESS_KEY_ID
  value: {{ .Values.storage.accessKeyIds.read | quote }}
- name: TPS_STORAGE_READ_SECRET_ACCESS_KEY_FILE
  value: /run/secrets/storage_read_secret_key
- name: TPS_STORAGE_SCANNER_ACCESS_KEY_ID
  value: {{ .Values.storage.accessKeyIds.scanner | quote }}
- name: TPS_STORAGE_SCANNER_SECRET_ACCESS_KEY_FILE
  value: /run/secrets/storage_scanner_secret_key
{{ include "tps.smtpEnv" . }}
- name: TPS_CLAMD_HOST
  value: {{ .Values.clamd.host | quote }}
- name: TPS_CLAMD_PORT
  value: {{ .Values.clamd.port | quote }}
# ADR 0047: how long one request waits for a scan. Larger files wait longer, in the worker (ADR 0065).
- name: TPS_CLAMD_TIMEOUT_MS
  value: '25000'
- name: TPS_FILES_MAX_STORES
  value: '4'
- name: TPS_SUBJECT_KEK_FILE
  value: /run/secrets/subject_kek
- name: TPS_SUBJECT_KEK_VERSION
  value: {{ .Values.subjectKekVersion | quote }}
- name: TPS_PORTAL_ORIGIN
  value: {{ include "tps.origin" (dict "root" . "host" .Values.hosts.portal) | quote }}
{{- end }}

{{/* The mail relay. */}}
{{- define "tps.smtpEnv" -}}
- name: TPS_SMTP_HOST
  value: {{ .Values.smtp.host | quote }}
- name: TPS_SMTP_PORT
  value: {{ .Values.smtp.port | quote }}
- name: TPS_SMTP_TLS
  value: {{ .Values.smtp.tls | quote }}
- name: TPS_SMTP_FROM
  value: {{ .Values.smtp.from | quote }}
- name: TPS_SMTP_SKIP_TEST_DOMAINS
  value: {{ ternary "1" "0" (ne .Values.smtp.skipTestDomains false) | quote }}
{{- if .Values.smtp.user }}
- name: TPS_SMTP_USER
  value: {{ .Values.smtp.user | quote }}
- name: TPS_SMTP_PASSWORD_FILE
  value: /run/secrets/smtp_password
{{- end }}
{{- if .Values.smtp.mailingHost }}
- name: TPS_SMTP_MAILING_HOST
  value: {{ .Values.smtp.mailingHost | quote }}
{{- end }}
{{- if .Values.smtp.mailingUser }}
- name: TPS_SMTP_MAILING_USER
  value: {{ .Values.smtp.mailingUser | quote }}
- name: TPS_SMTP_MAILING_PASSWORD_FILE
  value: /run/secrets/smtp_mailing_password
{{- end }}
{{- end }}

{{/* The operator commands (apps/api/src/operator/), as app_worker, as compose.yaml's operator service. */}}
{{- define "tps.operatorEnv" -}}
{{ include "tps.databaseEnv" . }}
{{ include "tps.smtpEnv" . }}
- name: TPS_CONSOLE_ORIGIN
  value: {{ include "tps.origin" (dict "root" . "host" .Values.hosts.console) | quote }}
- name: TPS_PORTAL_ORIGIN
  value: {{ include "tps.origin" (dict "root" . "host" .Values.hosts.portal) | quote }}
- name: TPS_DB_APP_WORKER_PASSWORD_FILE
  value: /run/secrets/app_worker_password
{{- end }}

{{/*
A store behind a private certificate authority, for the backup job and the
restore drill. The AWS CLI trusts a bundle given to it in place of its own
list, so each store takes the extra certificates only where it says it
needs them (privateCa).
*/}}
{{- define "tps.backupCaEnv" -}}
{{- if .Values.extraCaCertificates.configMap }}
- name: NODE_EXTRA_CA_CERTS
  value: /etc/tps/ca/extra.crt
{{- end }}
{{- if .Values.backup.store.privateCa }}
- name: TPS_BACKUP_STORE_CA_FILE
  value: /etc/tps/ca/extra.crt
{{- end }}
{{- if .Values.storage.privateCa }}
- name: TPS_STORAGE_CA_FILE
  value: /etc/tps/ca/extra.crt
{{- end }}
{{- end }}
