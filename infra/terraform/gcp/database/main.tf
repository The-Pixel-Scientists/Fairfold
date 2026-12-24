# SPDX-License-Identifier: AGPL-3.0-or-later

terraform {
  required_version = "1.13.1"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "7.46.2"
    }
  }

  # bucket and prefix come from -backend-config (see the README).
  backend "gcs" {}
}

locals {
  name   = "tps-${var.environment}-${var.cell}"
  region = coalesce(var.region, { uk = "europe-west2" }[var.cell])
}

provider "google" {
  project = var.project
  region  = local.region
  default_labels = {
    environment = var.environment
    cell        = var.cell
  }
}

# Created by the network root. Looked up by name, so this root never reads
# that root's state.
data "google_compute_network" "vpc" {
  name = local.name
}

module "postgres" {
  source = "../../modules/gcp-postgres"

  project         = var.project
  name            = local.name
  region          = local.region
  network         = data.google_compute_network.vpc.id
  tier            = var.tier
  operators_group = var.operators_group
  operators_kind  = var.operators_kind

  admin_service_account = google_service_account.db_admin.email
  availability_type     = var.availability_type

  backups                   = var.backups
  retained_backups          = var.retained_backups
  point_in_time_recovery    = var.point_in_time_recovery
  max_connections           = var.max_connections
  max_locks_per_transaction = var.max_locks_per_transaction
  labels = {
    environment = var.environment
    cell        = var.cell
  }
}

# The account the services root's prepare job runs the roles script as,
# inside the cell's network, so no operator's machine needs a route to the
# private address. It holds no project role but its login to this instance.
resource "google_service_account" "db_admin" {
  account_id   = "${local.name}-db-admin"
  display_name = "Fairfold ${var.environment} ${var.cell} roles script"
}
