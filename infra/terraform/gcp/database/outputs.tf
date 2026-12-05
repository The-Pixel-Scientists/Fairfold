# SPDX-License-Identifier: AGPL-3.0-or-later

output "host" {
  description = "Host name for TPS_DB_HOST; the server certificate names it."
  value       = module.postgres.host
}

output "private_ip" {
  description = "Private address of the instance."
  value       = module.postgres.private_ip
}

output "connection_name" {
  description = "Instance connection name (project:region:instance), for gcloud and logs."
  value       = module.postgres.connection_name
}

output "ca_certificate" {
  description = "Server CA certificates in PEM, for TPS_DB_TLS_CA. Public, not a secret."
  value       = module.postgres.ca_certificate
}

output "admin_service_account" {
  description = "The prepare job's service account, which the services root runs it as."
  value       = google_service_account.db_admin.email
}

output "admin_role" {
  description = "The prepare job's admin role name, for TPS_DB_SUPERUSER."
  value       = module.postgres.admin_role
}
