# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Plans this root against a mocked provider, so no Google account is used.
# Run with: tofu -chdir=infra/terraform/gcp/scanner test

mock_provider "google" {
  mock_resource "google_service_account" {
    defaults = {
      email  = "tps-staging-uk-scanner@tps-test.iam.gserviceaccount.com"
      member = "serviceAccount:tps-staging-uk-scanner@tps-test.iam.gserviceaccount.com"
    }
  }

  mock_data "google_compute_subnetwork" {
    defaults = {
      ip_cidr_range = "10.10.0.0/22"
    }
  }
}

variables {
  project     = "tps-test"
  environment = "staging"
  cell        = "uk"
}

run "clamd_is_private_and_reached_only_from_the_cloud_run_subnet" {
  command = plan

  assert {
    condition     = length(google_compute_instance.scanner.network_interface[0].access_config) == 0
    error_message = "The scanner must have no external address."
  }

  assert {
    condition = (
      google_compute_firewall.clamd.source_ranges == toset(["10.10.0.0/22"]) &&
      one(google_compute_firewall.clamd.allow).ports == tolist(["3310"])
    )
    error_message = "Only the Cloud Run subnet may reach the scanner, and only on clamd's port."
  }

  assert {
    condition     = google_compute_instance.scanner.service_account[0].email == "tps-staging-uk-scanner@tps-test.iam.gserviceaccount.com"
    error_message = "The scanner must run as its own account, not the default one."
  }
}

run "a_demo_scanner_runs_beside_the_demo_in_belgium" {
  command = plan

  variables {
    region = "europe-west1"
  }

  assert {
    condition = (
      google_compute_instance.scanner.zone == "europe-west1-b" &&
      google_compute_address.scanner.region == "europe-west1"
    )
    error_message = "The scanner must be in the region given, in a zone that region has."
  }
}

run "production_keeps_its_region" {
  command = plan

  variables {
    environment = "production"
    region      = "europe-west1"
  }

  expect_failures = [var.region]
}

run "a_demo_scanner_is_a_small_spot_machine_that_reloads_in_place" {
  command = plan

  variables {
    machine_type = "e2-small"
    spot         = true
    low_memory   = true
  }

  assert {
    condition = (
      google_compute_instance.scanner.scheduling[0].provisioning_model == "SPOT" &&
      strcontains(google_compute_instance.scanner.metadata["startup-script"], "CLAMD_CONF_ConcurrentDatabaseReload=no") &&
      strcontains(google_compute_instance.scanner.metadata["startup-script"], "FRESHCLAM_CONF_TestDatabases=no")
    )
    error_message = "A demo scanner must be Spot, and never hold its signatures twice, to fit in 2 GB."
  }
}
