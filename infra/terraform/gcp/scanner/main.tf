# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The cell's virus scanner (ADR 0047): ClamAV on one private machine in the
# Cloud Run subnet, because clamd speaks plain TCP and Cloud Run serves only
# HTTP. The API and worker reach it at a fixed internal address on port
# 3310, which the services root takes as TPS_CLAMD_HOST. It has no external
# address; it fetches signature updates through the cell's Cloud NAT. Applied
# after the network root, which it finds by name.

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
  # Belgium has no zone a.
  zone = "${local.region}-${lookup({ "europe-west1" = "b" }, local.region, "a")}"

  # The stack's image and settings (infra/compose/compose.stack.yaml), with
  # freshclam left on: here the machine can reach the signature mirrors.
  clamav_image = "clamav/clamav:1.5.4@sha256:7054e3f34308c384ea43cd786ea17abf899bd44af40af9f1b099853d7a5c214e"
  # In 2 GB, neither clamd nor freshclam may load a second copy of the
  # signatures, which take nearly 1 GB, beside the one in use.
  clamd_settings = merge(var.low_memory ? {
    CLAMD_CONF_ConcurrentDatabaseReload = "no"
    FRESHCLAM_CONF_TestDatabases        = "no"
    } : {}, {
    CLAMD_CONF_AlertExceedsMax = "yes"
    CLAMD_CONF_AlertEncrypted  = "yes"
    CLAMD_CONF_AlertOLE2Macros = "yes"
    CLAMD_CONF_StreamMaxLength = "100M"
    CLAMD_CONF_MaxFileSize     = "100M"
    CLAMD_CONF_MaxScanSize     = "400M"
    CLAMD_CONF_MaxScanTime     = "110000"
  })
}

provider "google" {
  project = var.project
  region  = local.region
  default_labels = {
    environment = var.environment
    cell        = var.cell
  }
}

resource "google_project_service" "compute" {
  service            = "compute.googleapis.com"
  disable_on_destroy = false
}

data "google_compute_network" "vpc" {
  name = local.name
}

data "google_compute_subnetwork" "run" {
  name   = "${local.name}-run"
  region = local.region
}

# Holds no role: the machine pulls a public image and writes nothing to
# Google Cloud. Without it, the machine would run as the default account.
resource "google_service_account" "scanner" {
  account_id   = "${local.name}-scanner"
  display_name = "ClamAV scanner"
  description  = "Runs the ClamAV machine, and nothing else."
}

resource "google_compute_address" "scanner" {
  name         = "${local.name}-scanner"
  region       = local.region
  address_type = "INTERNAL"
  subnetwork   = data.google_compute_subnetwork.run.id
}

# Container-Optimized OS runs ClamAV as a container on every boot. Nothing
# else listens.
resource "google_compute_instance" "scanner" {
  name         = "${local.name}-scanner"
  zone         = local.zone
  machine_type = var.machine_type
  tags         = ["${local.name}-scanner"]
  # So an apply starts a machine that Google or a person stopped.
  desired_status            = "RUNNING"
  allow_stopping_for_update = true

  boot_disk {
    initialize_params {
      image = "cos-cloud/cos-stable"
      size  = 20
      type  = "pd-balanced"
    }
  }

  network_interface {
    subnetwork = data.google_compute_subnetwork.run.id
    network_ip = google_compute_address.scanner.address
  }

  service_account {
    email  = google_service_account.scanner.email
    scopes = ["cloud-platform"]
  }

  # A Spot machine that Google stops is started again by the next apply, or
  # by `gcloud compute instances start`.
  scheduling {
    provisioning_model          = var.spot ? "SPOT" : "STANDARD"
    preemptible                 = var.spot
    automatic_restart           = !var.spot
    instance_termination_action = var.spot ? "STOP" : null
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    block-project-ssh-keys = "true"
    enable-oslogin         = "TRUE"
    startup-script = join("\n", concat(
      ["#!/bin/bash", "docker rm --force clamav >/dev/null 2>&1 || true"],
      [join(" ", concat(
        ["docker run --detach --name clamav --restart always --publish 3310:3310"],
        [for name, value in local.clamd_settings : "--env ${name}=${value}"],
        [local.clamav_image],
      ))],
    ))
  }

  depends_on = [google_project_service.compute]
}

# The network root denies all ingress; this admits clamd's port from the
# Cloud Run subnet only, to this machine only.
resource "google_compute_firewall" "clamd" {
  name          = "${local.name}-allow-clamd"
  network       = data.google_compute_network.vpc.id
  direction     = "INGRESS"
  priority      = 1000
  source_ranges = [data.google_compute_subnetwork.run.ip_cidr_range]
  target_tags   = ["${local.name}-scanner"]

  allow {
    protocol = "tcp"
    ports    = ["3310"]
  }
}
