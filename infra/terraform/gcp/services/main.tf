# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The cell's workloads on Cloud Run, the files bucket, the secrets they mount
# and an identity for each. Applied after the network and database roots,
# which it finds by name, never by reading their state.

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

  # The name on the server certificate, as the database root's host output.
  db_host = trimsuffix(one([
    for d in data.google_sql_database_instance.db.dns_names : d.name
    if d.connection_type == "PRIVATE_SERVICES_ACCESS"
  ]), ".")

  # A demo is served from Cloud Run's own addresses, which follow from the
  # service's name and the project's number, so they are known before the
  # services exist.
  # With var.domains, Cloud Run's domain mapping serves its own names.
  origin = {
    for app in ["console", "portal"] : app => (
      !var.demo ? { console = var.console_origin, portal = var.portal_origin }[app]
      : var.domains != null ? "https://${var.domains[app]}"
      : "https://${local.name}-${app}-${data.google_project.this.number}.${local.region}.run.app"
    )
  }

  # Staging and production send everything through the VPC and its NAT; a
  # demo, which has no NAT, only what goes to the database.
  egress = var.demo ? "PRIVATE_RANGES_ONLY" : "ALL_TRAFFIC"
}

provider "google" {
  project = var.project
  region  = local.region
  default_labels = {
    environment = var.environment
    cell        = var.cell
  }
}

resource "google_project_service" "api" {
  for_each = toset([
    "cloudscheduler.googleapis.com",
    "iam.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
  ])

  service            = each.value
  disable_on_destroy = false
}

data "google_compute_network" "vpc" {
  name = local.name
}

data "google_compute_subnetwork" "run" {
  name   = "${local.name}-run"
  region = local.region
}

data "google_sql_database_instance" "db" {
  name = "${local.name}-postgres"
}

data "google_sql_ca_certs" "db" {
  instance = data.google_sql_database_instance.db.name
}

data "google_project" "this" {
  project_id = var.project
}
