# SPDX-License-Identifier: AGPL-3.0-or-later

# Operators log in with their own Google identity. Membership of
# cloudsqlsuperuser lets them run the roles script and migrations. A project
# with no Cloud Identity groups names one person instead.
resource "google_sql_user" "operators" {
  instance       = google_sql_database_instance.main.name
  name           = var.operators_group
  type           = var.operators_kind == "group" ? "CLOUD_IAM_GROUP" : "CLOUD_IAM_USER"
  database_roles = ["cloudsqlsuperuser"]
}

resource "google_project_iam_member" "operators_login" {
  project = var.project
  role    = "roles/cloudsql.instanceUser"
  member  = "${var.operators_kind}:${var.operators_group}"

  condition {
    title      = "${google_sql_database_instance.main.name} only"
    expression = "resource.type == \"sqladmin.googleapis.com/Instance\" && resource.name == \"projects/${var.project}/instances/${google_sql_database_instance.main.name}\""
  }
}

# The roles-script job (the services root's prepare job) logs in as this
# account, an admin like the operators, so the roles script runs inside the
# cell's network. Cloud SQL names an account's role by its email without
# ".gserviceaccount.com".
resource "google_sql_user" "admin" {
  count          = var.admin_service_account == null ? 0 : 1
  instance       = google_sql_database_instance.main.name
  name           = trimsuffix(var.admin_service_account, ".gserviceaccount.com")
  type           = "CLOUD_IAM_SERVICE_ACCOUNT"
  database_roles = ["cloudsqlsuperuser"]
}

resource "google_project_iam_member" "admin_login" {
  count   = var.admin_service_account == null ? 0 : 1
  project = var.project
  role    = "roles/cloudsql.instanceUser"
  member  = "serviceAccount:${var.admin_service_account}"

  condition {
    title      = "${google_sql_database_instance.main.name} only"
    expression = "resource.type == \"sqladmin.googleapis.com/Instance\" && resource.name == \"projects/${var.project}/instances/${google_sql_database_instance.main.name}\""
  }
}
