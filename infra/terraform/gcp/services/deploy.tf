# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The release pipeline's deployer (the release root) may change the image of
# api, console, portal, the worker and the migrate job, run the migrate job,
# and act as those five workloads' service accounts, which Cloud Run needs to
# deploy them. Nothing more, and nothing on the tenant-create job.
#
# In a demo with personas it may also push the demo seed image it builds
# from the tag (never a release image, ADR 0005) to the seed image's own
# repository, change the demo-reset job's image and run it, so a release
# reaches the demo with no hand steps (.github/workflows/release.yml,
# promote-demo), unless it raises the roles script's version: a person then
# runs the prepare job first.

data "google_service_account" "deployer" {
  account_id = "${local.name}-deployer"
}

locals {
  deployer    = "serviceAccount:${data.google_service_account.deployer.email}"
  deploy_role = "projects/${var.project}/roles/${replace("${local.name}-deploy", "-", "_")}"
  run_role    = "projects/${var.project}/roles/${replace("${local.name}-run-job", "-", "_")}"
  deployed    = toset(["api", "worker", "migrate", "console", "portal"])
}

resource "google_cloud_run_v2_service_iam_member" "deployer" {
  for_each = google_cloud_run_v2_service.service

  name     = each.value.name
  location = each.value.location
  role     = local.deploy_role
  member   = local.deployer
}

resource "google_cloud_run_v2_worker_pool_iam_member" "deployer" {
  count = length(google_cloud_run_v2_worker_pool.worker)

  name     = google_cloud_run_v2_worker_pool.worker[0].name
  location = google_cloud_run_v2_worker_pool.worker[0].location
  role     = local.deploy_role
  member   = local.deployer
}

resource "google_cloud_run_v2_job_iam_member" "deployer" {
  for_each = { deploy = local.deploy_role, run = local.run_role }

  name     = google_cloud_run_v2_job.migrate.name
  location = google_cloud_run_v2_job.migrate.location
  role     = each.value
  member   = local.deployer
}

resource "google_service_account_iam_member" "deployer" {
  for_each = local.deployed

  service_account_id = google_service_account.workload[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = local.deployer
}

resource "google_cloud_run_v2_job_iam_member" "deployer_demo_reset" {
  for_each = length(google_cloud_run_v2_job.demo_reset) == 0 ? {} : { deploy = local.deploy_role, run = local.run_role }

  name     = google_cloud_run_v2_job.demo_reset[0].name
  location = google_cloud_run_v2_job.demo_reset[0].location
  role     = each.value
  member   = local.deployer
}

# The repository the demo seed image came from, which the demo script made
# (infra/terraform/demo/cell.sh seed-image): location, project, repository.
locals {
  seed_repository = var.demo_seed_image == null ? null : regex(
    "^([a-z0-9-]+)-docker\\.pkg\\.dev/([a-z0-9-]+)/([a-z0-9-]+)/", var.demo_seed_image
  )
}

resource "google_artifact_registry_repository_iam_member" "deployer_demo_seed" {
  count = length(google_cloud_run_v2_job.demo_reset)

  project    = local.seed_repository[1]
  location   = local.seed_repository[0]
  repository = local.seed_repository[2]
  role       = "roles/artifactregistry.writer"
  member     = local.deployer
}

# The worker pool became optional with var.demo; a cell made before keeps it.
moved {
  from = google_cloud_run_v2_worker_pool_iam_member.deployer
  to   = google_cloud_run_v2_worker_pool_iam_member.deployer[0]
}
