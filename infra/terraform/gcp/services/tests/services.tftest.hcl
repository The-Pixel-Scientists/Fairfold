# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Applies this root against a mocked provider, so no Google account is used,
# and checks the rules a reviewer would otherwise check by eye. Run with:
# tofu -chdir=infra/terraform/gcp/services test

mock_provider "google" {
  # IAM members are validated even when mocked, so a random string won't do.
  mock_resource "google_service_account" {
    defaults = {
      name   = "projects/tps-test/serviceAccounts/x@tps-test.iam.gserviceaccount.com"
      email  = "x@tps-test.iam.gserviceaccount.com"
      member = "serviceAccount:x@tps-test.iam.gserviceaccount.com"
    }
  }

  mock_data "google_service_account" {
    defaults = {
      email  = "tps-staging-uk-deployer@tps-test.iam.gserviceaccount.com"
      member = "serviceAccount:tps-staging-uk-deployer@tps-test.iam.gserviceaccount.com"
    }
  }

  mock_resource "google_cloud_run_domain_mapping" {
    defaults = {
      status = [{
        conditions          = []
        mapped_route_name   = "x"
        observed_generation = 1
        url                 = ""
        resource_records    = [{ name = "console", type = "CNAME", rrdata = "ghs.googlehosted.com." }]
      }]
    }
  }

  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }

  mock_data "google_sql_database_instance" {
    defaults = {
      dns_names = [
        {
          name            = "a1b2c3d4e5f6.1a2b3c4d5e6f.europe-west2.sql.goog."
          connection_type = "PRIVATE_SERVICES_ACCESS"
          dns_scope       = "INSTANCE"
        },
      ]
    }
  }
}

variables {
  project     = "tps-test"
  environment = "staging"
  cell        = "uk"
  images = {
    api     = "europe-west2-docker.pkg.dev/tps-test/release/api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    console = "europe-west2-docker.pkg.dev/tps-test/release/console@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    portal  = "europe-west2-docker.pkg.dev/tps-test/release/portal@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  }
  console_origin  = "https://console.example.org"
  portal_origin   = "https://grants.example.org"
  api_trust_proxy = "35.191.0.0/16,130.211.0.0/22"
  clamd           = { host = "clamd.internal", port = 3310 }
  smtp            = { host = "smtp.example.org", port = 587, tls = "starttls", user = "relay", from = "grants@example.org" }
}

run "workloads_are_private_and_route_through_the_vpc" {
  assert {
    condition = alltrue([
      for service in google_cloud_run_v2_service.service :
      service.ingress == "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER" && service.default_uri_disabled
    ])
    error_message = "api, console and portal must take traffic only from the load balancer."
  }

  assert {
    condition = alltrue(concat(
      [for service in google_cloud_run_v2_service.service : service.template[0].vpc_access[0].egress == "ALL_TRAFFIC"],
      [google_cloud_run_v2_worker_pool.worker[0].template[0].vpc_access[0].egress == "ALL_TRAFFIC"],
      [google_cloud_run_v2_job.migrate.template[0].template[0].vpc_access[0].egress == "ALL_TRAFFIC"],
      [google_cloud_run_v2_job.tenant_create.template[0].template[0].vpc_access[0].egress == "ALL_TRAFFIC"],
      [google_cloud_run_v2_job.mail_test.template[0].template[0].vpc_access[0].egress == "ALL_TRAFFIC"],
      [google_cloud_run_v2_job.prepare.template[0].template[0].vpc_access[0].egress == "ALL_TRAFFIC"],
    ))
    error_message = "Every workload must send all its traffic through the VPC."
  }

  assert {
    condition     = google_cloud_run_v2_worker_pool.worker[0].scaling[0].manual_instance_count == 1
    error_message = "The worker must always run one instance."
  }

  assert {
    condition     = google_cloud_run_v2_service.service["api"].template[0].timeout == "150s"
    error_message = "The API's request timeout must be the proxy's, 150 seconds (ADR 0030)."
  }
}

run "secrets_stay_with_the_workloads_that_use_them" {
  assert {
    condition = alltrue([
      for key in keys(google_secret_manager_secret_iam_member.reader) :
      !endswith(key, "/console") && !endswith(key, "/portal")
    ])
    error_message = "The console and portal must hold no secret."
  }

  assert {
    condition = alltrue([
      for key in keys(google_secret_manager_secret_iam_member.reader) :
      !startswith(key, "db-migrator-password/") || contains(["db-migrator-password/migrate", "db-migrator-password/prepare"], key)
    ])
    error_message = "Only the migrate job, and the prepare job that sets it, may read the migrator's password."
  }

  assert {
    condition     = !contains(keys(google_secret_manager_secret_iam_member.reader), "storage-removal/api")
    error_message = "The API must never hold the removal key (ADR 0030)."
  }

  assert {
    condition = toset([
      for key in keys(google_secret_manager_secret_iam_member.reader) : key if endswith(key, "/operator")
    ]) == toset(["db-app-worker-password/operator", "db-ca/operator", "smtp-password/operator"])
    error_message = "The tenant-create and mail-test jobs must read app_worker's password, the database CA and the mail password, and nothing else."
  }
}

run "the_prepare_job_runs_the_roles_script_as_the_admin_account" {
  assert {
    condition     = google_cloud_run_v2_job.prepare.template[0].template[0].service_account == "tps-staging-uk-deployer@tps-test.iam.gserviceaccount.com"
    error_message = "The prepare job must run as the database root's admin account (the mocked data source's email)."
  }

  assert {
    condition = toset([
      for key in keys(google_secret_manager_secret_iam_member.reader) : key if startswith(key, "db-backup-reader-password/")
    ]) == toset(["db-backup-reader-password/prepare"])
    error_message = "Only the prepare job may read the backup role's password."
  }

  assert {
    condition = (
      local.env["prepare"]["TPS_DB_ADMIN_MODE"] == "managed" &&
      local.env["prepare"]["TPS_DB_TLS"] == "verify-full" &&
      !contains(keys(local.env["prepare"]), "TPS_DB_SUPERUSER_PASSWORD_FILE")
    )
    error_message = "The prepare job must run the roles script in managed mode over verified TLS, with no stored admin password."
  }

  assert {
    condition = alltrue([
      for job in ["prepare", "migrate"] :
      local.env[job]["TPS_DB_SUPERUSER"] == local.env["prepare"]["TPS_DB_SUPERUSER"] &&
      local.env[job]["TPS_DB_BACKUPS"] == "off"
    ])
    error_message = "The migrate job checks the roles against the same admin role, and both turn the backup role off: Cloud SQL's own backups are the cell's (ADR 0011)."
  }
}

run "the_deployer_rolls_out_and_migrates_and_nothing_more" {
  assert {
    condition = (
      keys(google_cloud_run_v2_service_iam_member.deployer) == keys(google_cloud_run_v2_service.service) &&
      alltrue([for grant in google_cloud_run_v2_service_iam_member.deployer : grant.role == "projects/tps-test/roles/tps_staging_uk_deploy"])
    )
    error_message = "The deployer may only change the services' images."
  }

  assert {
    condition = alltrue([
      for grant in google_cloud_run_v2_job_iam_member.deployer : grant.name == google_cloud_run_v2_job.migrate.name
    ])
    error_message = "The only job the deployer may change or run is migrate, never tenant-create or mail-test."
  }

  assert {
    condition     = toset(keys(google_service_account_iam_member.deployer)) == toset(["api", "worker", "migrate", "console", "portal"])
    error_message = "The deployer may act as the five deployed workloads, never as the tenant-create job's account."
  }
}

run "files_bucket_keeps_one_private_copy" {
  assert {
    condition = (
      google_storage_bucket.files.public_access_prevention == "enforced" &&
      google_storage_bucket.files.uniform_bucket_level_access &&
      !google_storage_bucket.files.versioning[0].enabled &&
      google_storage_bucket.files.soft_delete_policy[0].retention_duration_seconds == 0
    )
    error_message = "The files bucket must be private, unversioned and without soft delete (ADR 0030)."
  }

  assert {
    condition = alltrue([
      for grant in google_storage_bucket_iam_member.files : length(grant.condition) == 1
    ])
    error_message = "Every object grant on the files bucket must be limited to its prefixes."
  }
}

run "an_image_by_tag_is_refused" {
  command = plan

  variables {
    images = {
      api     = "europe-west2-docker.pkg.dev/tps-test/release/api:latest"
      console = "europe-west2-docker.pkg.dev/tps-test/release/console:latest"
      portal  = "europe-west2-docker.pkg.dev/tps-test/release/portal:latest"
    }
  }

  expect_failures = [var.images]
}

run "a_demo_runs_the_api_beside_each_web_server" {
  variables {
    demo            = true
    console_origin  = null
    portal_origin   = null
    api_trust_proxy = null
  }

  assert {
    condition     = toset(keys(google_cloud_run_v2_service.service)) == toset(["console", "portal"]) && length(google_cloud_run_v2_worker_pool.worker) == 0
    error_message = "A demo has only the console and portal services, and no worker pool."
  }

  assert {
    condition = (
      join(",", [for c in google_cloud_run_v2_service.service["console"].template[0].containers : c.name]) == "web,api,worker" &&
      join(",", [for c in google_cloud_run_v2_service.service["portal"].template[0].containers : c.name]) == "web,api" &&
      join(",", google_cloud_run_v2_service.service["console"].template[0].containers[0].depends_on) == "api"
    )
    error_message = "The console runs web, api and worker, the portal web and api, and each web server waits for its API."
  }

  assert {
    condition = alltrue([
      for service in google_cloud_run_v2_service.service :
      service.ingress == "INGRESS_TRAFFIC_ALL" && !service.default_uri_disabled &&
      service.template[0].scaling[0].max_instance_count == 1 &&
      service.template[0].vpc_access[0].egress == "PRIVATE_RANGES_ONLY"
    ])
    error_message = "A demo's services answer on run.app, run at most one instance each, and send only private traffic through the VPC."
  }

  assert {
    condition     = alltrue([for service in google_cloud_run_v2_service.service : !service.invoker_iam_disabled])
    error_message = "A demo must not be public until public is set."
  }

  assert {
    condition = (
      local.env["api"]["TPS_API_TRUST_PROXY"] == "127.0.0.1/32" &&
      local.env["api"]["TPS_CONSOLE_ORIGIN"] == "https://tps-staging-uk-console-123456789012.europe-west2.run.app" &&
      local.env["api"]["TPS_PORTAL_ORIGIN"] == "https://tps-staging-uk-portal-123456789012.europe-west2.run.app" &&
      !contains(keys(local.env["api"]), "TPS_DEMO") &&
      contains(google_cloud_run_v2_service.service["portal"].template[0].containers[0].args, "--front-end")
    )
    error_message = "A demo's API listens beside the web server, trusts only it, and knows its run.app origins."
  }

  assert {
    condition = (
      contains(keys(google_secret_manager_secret_iam_member.reader), "storage-removal/api") &&
      google_cloud_run_v2_service.service["console"].template[0].service_account == google_service_account.workload["api"].email
    )
    error_message = "In a demo the services run as the API's account, which reads the worker's secrets for the worker beside it."
  }

  assert {
    condition = alltrue(flatten([
      for service in google_cloud_run_v2_service.service : [
        for container in service.template[0].containers : container.resources[0].cpu_idle
      ]
    ]))
    error_message = "A demo must be billed only while it answers, or keeping it awake would cost money."
  }

  assert {
    condition = alltrue([
      for job in ["prepare", "migrate", "demo_reset"] :
      local.plain_env[job]["TPS_DB_BACKUPS"] == "off"
    ])
    error_message = "A demo is never backed up, so its roles jobs turn the backup role off."
  }
}

run "a_public_demo_with_personas_and_a_nightly_reset" {
  variables {
    demo            = true
    public          = true
    personas        = true
    demo_seed_image = "europe-west2-docker.pkg.dev/tps-test/demo/seed@sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
    reset_schedule  = "0 3 * * *"
    console_origin  = null
    portal_origin   = null
    api_trust_proxy = null
  }

  assert {
    condition     = alltrue([for service in google_cloud_run_v2_service.service : service.invoker_iam_disabled]) && length(google_cloud_run_v2_service.service) == 2
    error_message = "public opens the console and portal, and nothing else."
  }

  assert {
    condition     = local.env["api"]["TPS_DEMO"] == "1" && !contains(keys(local.env["worker"]), "TPS_DEMO")
    error_message = "personas sets TPS_DEMO on the API only."
  }

  assert {
    condition = (
      google_cloud_run_v2_job.demo_reset[0].template[0].template[0].service_account == google_service_account.workload["migrate"].email &&
      join(",", google_cloud_run_v2_job.demo_reset[0].template[0].template[0].containers[0].args) == "reset" &&
      google_cloud_scheduler_job.demo_reset[0].schedule == "0 3 * * *"
    )
    error_message = "The reset runs as migrate's account, from the seed image, on the schedule given."
  }

  assert {
    condition     = google_cloud_run_v2_job_iam_member.demo_reset_scheduler[0].name == google_cloud_run_v2_job.demo_reset[0].name
    error_message = "The schedule's account may run the reset job only."
  }

  assert {
    condition = (
      toset(keys(google_cloud_run_v2_job_iam_member.deployer_demo_reset)) == toset(["deploy", "run"]) &&
      alltrue([for grant in google_cloud_run_v2_job_iam_member.deployer_demo_reset : grant.name == google_cloud_run_v2_job.demo_reset[0].name])
    )
    error_message = "The deployer may change and run the demo-reset job, so a release reseeds the demo."
  }

  assert {
    condition = (
      google_artifact_registry_repository_iam_member.deployer_demo_seed[0].repository == "demo" &&
      google_artifact_registry_repository_iam_member.deployer_demo_seed[0].location == "europe-west2" &&
      google_artifact_registry_repository_iam_member.deployer_demo_seed[0].role == "roles/artifactregistry.writer"
    )
    error_message = "The deployer may push to the seed image's own repository and to no other."
  }
}

run "a_demo_costs_nothing_while_nobody_uses_it_unless_told_to" {
  variables {
    demo            = true
    public          = true
    console_origin  = null
    portal_origin   = null
    api_trust_proxy = null
    clamd           = null
  }

  assert {
    condition = (
      alltrue([for service in google_cloud_run_v2_service.service : service.template[0].scaling[0].min_instance_count == 0]) &&
      length(google_cloud_scheduler_job.keep_awake) == 0
    )
    error_message = "A demo's services must stop when nobody uses them, unless always_on or keep_awake names them."
  }

  assert {
    condition     = local.env["api"]["TPS_SCANNER"] == "off" && local.env["worker"]["TPS_SCANNER"] == "off"
    error_message = "With no scanner, the API and the worker must be told so."
  }

  assert {
    condition = alltrue(flatten([
      for service in google_cloud_run_v2_service.service : [
        for container in service.template[0].containers : container.resources[0].startup_cpu_boost
      ]
    ]))
    error_message = "Every container of a demo must start with the extra processor."
  }
}

run "a_demo_with_everything_switched_on" {
  variables {
    demo            = true
    public          = true
    console_origin  = null
    portal_origin   = null
    api_trust_proxy = null
    always_on       = ["console"]
    keep_awake      = { console = "*/5 * * * *", portal = "*/5 * * * *" }
  }

  assert {
    condition = (
      google_cloud_run_v2_service.service["console"].template[0].scaling[0].min_instance_count == 1 &&
      google_cloud_run_v2_service.service["portal"].template[0].scaling[0].min_instance_count == 0
    )
    error_message = "always_on must keep one instance of the services it names, and of no other."
  }

  assert {
    condition = (
      join(",", keys(google_cloud_scheduler_job.keep_awake)) == "console,portal" &&
      google_cloud_scheduler_job.keep_awake["portal"].http_target[0].uri == "https://tps-staging-uk-portal-123456789012.europe-west2.run.app/"
    )
    error_message = "keep_awake must ask for the first page of the services it names, and of no other."
  }

  assert {
    condition     = local.env["api"]["TPS_CLAMD_HOST"] == "clamd.internal" && !contains(keys(local.env["api"]), "TPS_SCANNER")
    error_message = "With a scanner, the API must be given its address and nothing that turns it off."
  }
}

run "only_a_demo_runs_without_a_scanner_or_stays_awake" {
  command = plan

  variables {
    clamd      = null
    always_on  = ["console"]
    keep_awake = { portal = "*/5 * * * *" }
  }

  expect_failures = [var.clamd, var.always_on, var.keep_awake]
}

run "a_demo_is_refused_in_production" {
  command = plan

  variables {
    environment = "production"
    demo        = true
  }

  expect_failures = [var.demo]
}

run "personas_need_the_demo_layout" {
  command = plan

  variables {
    personas = true
    public   = true
  }

  expect_failures = [var.personas, var.public]
}

run "staging_needs_its_origins" {
  command = plan

  variables {
    console_origin = null
  }

  expect_failures = [google_cloud_run_v2_service.service]
}

run "a_demo_on_its_own_domains_in_belgium" {
  variables {
    demo            = true
    region          = "europe-west1"
    domains         = { console = "console.demo.example.org", portal = "grants.demo.example.org" }
    console_origin  = null
    portal_origin   = null
    api_trust_proxy = null
  }

  assert {
    condition = (
      local.env["api"]["TPS_CONSOLE_ORIGIN"] == "https://console.demo.example.org" &&
      local.env["api"]["TPS_PORTAL_ORIGIN"] == "https://grants.demo.example.org" &&
      google_cloud_run_domain_mapping.demo["portal"].spec[0].route_name == google_cloud_run_v2_service.service["portal"].name &&
      google_cloud_run_v2_service.service["portal"].location == "europe-west1"
    )
    error_message = "A demo's own domains are its origins, each mapped to its service in the region given."
  }
}

run "domains_need_a_region_that_maps_them" {
  command = plan

  variables {
    demo            = true
    domains         = { console = "console.demo.example.org", portal = "grants.demo.example.org" }
    console_origin  = null
    portal_origin   = null
    api_trust_proxy = null
  }

  expect_failures = [google_cloud_run_domain_mapping.demo]
}

run "production_keeps_its_region" {
  command = plan

  variables {
    environment = "production"
    region      = "europe-west1"
  }

  expect_failures = [var.region]
}
