# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The worker, the migrate, prepare, tenant-create and mail-test jobs, from
# the API's image by digest, each as its own service account, with all their
# traffic leaving through the cell's VPC and no ingress. The worker is a worker pool, not a
# service: it opens no port (ADR 0009), and a service must answer on one to
# start. The jobs run only when an operator, or for migrate the release
# pipeline, executes them.

# One instance, always running with its CPU, and no ingress of any kind. A
# demo has none: its worker runs beside the console's web server.
resource "google_cloud_run_v2_worker_pool" "worker" {
  count = var.demo ? 0 : 1

  name     = "${local.name}-worker"
  location = local.region

  scaling {
    manual_instance_count = var.worker_instances
  }

  template {
    service_account = google_service_account.workload["worker"].email

    vpc_access {
      network_interfaces {
        network    = data.google_compute_network.vpc.id
        subnetwork = data.google_compute_subnetwork.run.id
      }
      egress = local.egress
    }

    containers {
      image = var.images.api
      args  = ["node", "apps/api/src/worker.ts"]

      resources {
        limits = { cpu = "1", memory = var.worker_memory }
      }

      dynamic "env" {
        for_each = local.env["worker"]
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "volume_mounts" {
        for_each = local.mounts["worker"]
        content {
          name       = volume_mounts.key
          mount_path = "/run/secrets/${volume_mounts.key}"
        }
      }
    }

    dynamic "volumes" {
      for_each = local.mounts["worker"]
      content {
        name = volumes.key
        secret {
          secret = google_secret_manager_secret.secret[volumes.key].secret_id
          items {
            version = volumes.value.version
            path    = "value"
          }
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

# Applies pending migrations as migrator (ADR 0003), never as the operators'
# admin or the backup role. Not retried: a failed migration needs a person.
resource "google_cloud_run_v2_job" "migrate" {
  name     = "${local.name}-migrate"
  location = local.region

  template {
    task_count = 1

    template {
      service_account = google_service_account.workload["migrate"].email
      max_retries     = 0
      timeout         = "1800s"

      vpc_access {
        network_interfaces {
          network    = data.google_compute_network.vpc.id
          subnetwork = data.google_compute_subnetwork.run.id
        }
        egress = local.egress
      }

      containers {
        image = var.images.api
        args  = ["node", "packages/db/scripts/db.ts", "up"]

        resources {
          limits = { cpu = "1", memory = "512Mi" }
        }

        dynamic "env" {
          for_each = local.env["migrate"]
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "volume_mounts" {
          for_each = local.mounts["migrate"]
          content {
            name       = volume_mounts.key
            mount_path = "/run/secrets/${volume_mounts.key}"
          }
        }
      }

      dynamic "volumes" {
        for_each = local.mounts["migrate"]
        content {
          name = volumes.key
          secret {
            secret = google_secret_manager_secret.secret[volumes.key].secret_id
            items {
              version = volumes.value.version
              path    = "value"
            }
          }
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

# The operator's `pnpm tenant:create` (ADR 0019), as app_worker, run inside the
# cell with the arguments given at execution. Not retried: a second run could
# send a second invitation. The release pipeline can neither run it nor
# change it; it takes a new image when this root is applied.
resource "google_cloud_run_v2_job" "tenant_create" {
  name     = "${local.name}-tenant-create"
  location = local.region

  template {
    task_count = 1

    template {
      service_account = google_service_account.workload["operator"].email
      max_retries     = 0
      timeout         = "300s"

      vpc_access {
        network_interfaces {
          network    = data.google_compute_network.vpc.id
          subnetwork = data.google_compute_subnetwork.run.id
        }
        egress = local.egress
      }

      containers {
        image   = var.images.api
        command = ["node", "apps/api/src/operator/create-tenant.ts"]

        resources {
          limits = { cpu = "1", memory = "512Mi" }
        }

        dynamic "env" {
          for_each = local.env["operator"]
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "volume_mounts" {
          for_each = local.mounts["operator"]
          content {
            name       = volume_mounts.key
            mount_path = "/run/secrets/${volume_mounts.key}"
          }
        }
      }

      dynamic "volumes" {
        for_each = local.mounts["operator"]
        content {
          name = volumes.key
          secret {
            secret = google_secret_manager_secret.secret[volumes.key].secret_id
            items {
              version = volumes.value.version
              path    = "value"
            }
          }
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

# The operator's mail check (`node apps/api/src/operator/mail-test.ts --to
# <address>`): one plain message through the cell's relay, with the
# operator's settings, so a relay can be checked before anyone is invited or
# a mailing is sent. Same account, secrets and network as tenant-create; not
# retried, so one run sends at most one message.
resource "google_cloud_run_v2_job" "mail_test" {
  name     = "${local.name}-mail-test"
  location = local.region

  template {
    task_count = 1

    template {
      service_account = google_service_account.workload["operator"].email
      max_retries     = 0
      timeout         = "120s"

      vpc_access {
        network_interfaces {
          network    = data.google_compute_network.vpc.id
          subnetwork = data.google_compute_subnetwork.run.id
        }
        egress = local.egress
      }

      containers {
        image   = var.images.api
        command = ["node", "apps/api/src/operator/mail-test.ts"]

        resources {
          limits = { cpu = "1", memory = "512Mi" }
        }

        dynamic "env" {
          for_each = local.env["operator"]
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "volume_mounts" {
          for_each = local.mounts["operator"]
          content {
            name       = volume_mounts.key
            mount_path = "/run/secrets/${volume_mounts.key}"
          }
        }
      }

      dynamic "volumes" {
        for_each = local.mounts["operator"]
        content {
          name = volumes.key
          secret {
            secret = google_secret_manager_secret.secret[volumes.key].secret_id
            items {
              version = volumes.value.version
              path    = "value"
            }
          }
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

# The roles script (`db.ts prepare`) in managed mode, inside the cell's
# network, as the database root's admin account: it makes the database and
# sets each role's password from its secret. The admin role logs in with an
# access token from the metadata server, read as the job starts, so no
# password for it exists anywhere. An operator runs it before the first
# migration, after any change to a role's password, and from the new release's
# image when a release raises the roles script's version; the release pipeline
# can neither run nor change it.
resource "google_cloud_run_v2_job" "prepare" {
  name     = "${local.name}-prepare"
  location = local.region

  template {
    task_count = 1

    template {
      service_account = data.google_service_account.db_admin.email
      max_retries     = 0
      timeout         = "600s"

      vpc_access {
        network_interfaces {
          network    = data.google_compute_network.vpc.id
          subnetwork = data.google_compute_subnetwork.run.id
        }
        egress = local.egress
      }

      containers {
        image   = var.images.api
        command = ["/bin/sh", "-c"]
        args = [join(" ", [
          "TPS_DB_SUPERUSER_PASSWORD=$(node --eval \"fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } }).then((r) => r.json()).then((t) => process.stdout.write(t.access_token))\")",
          "exec node packages/db/scripts/db.ts prepare",
        ])]

        resources {
          limits = { cpu = "1", memory = "512Mi" }
        }

        dynamic "env" {
          for_each = local.env["prepare"]
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "volume_mounts" {
          for_each = local.mounts["prepare"]
          content {
            name       = volume_mounts.key
            mount_path = "/run/secrets/${volume_mounts.key}"
          }
        }
      }

      dynamic "volumes" {
        for_each = local.mounts["prepare"]
        content {
          name = volumes.key
          secret {
            secret = google_secret_manager_secret.secret[volumes.key].secret_id
            items {
              version = volumes.value.version
              path    = "value"
            }
          }
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

# The demo seed's reset (ADR 0005): as migrator, with the migrate job's
# settings and secrets, from the demo seed image, which is never a release
# image. It refuses a database the demo seed did not mark. The demo script
# runs it with the argument seed for the first fill; Cloud Scheduler runs
# it as it is, on var.reset_schedule.
#
# It also reads the bank details secret, to seal the demo payees' invented
# bank details as the API does (packages/db/seed/scenarios/demo/bank.ts).
# Only this job gets it: the migrate job itself never does.
locals {
  demo_reset_mounts = merge(local.mounts["migrate"], {
    bank-details-secret = {
      env     = local.secrets["bank-details-secret"].env
      version = "latest"
    }
  })
}

resource "google_secret_manager_secret_iam_member" "demo_reset_bank_details" {
  count = var.personas && var.demo_seed_image != null ? 1 : 0

  secret_id = google_secret_manager_secret.secret["bank-details-secret"].id
  role      = "roles/secretmanager.secretAccessor"
  member    = local.workload_accounts["migrate"]
}

resource "google_cloud_run_v2_job" "demo_reset" {
  count = var.personas && var.demo_seed_image != null ? 1 : 0

  name     = "${local.name}-demo-reset"
  location = local.region

  template {
    task_count = 1

    template {
      service_account = google_service_account.workload["migrate"].email
      max_retries     = 0
      timeout         = "3600s"

      vpc_access {
        network_interfaces {
          network    = data.google_compute_network.vpc.id
          subnetwork = data.google_compute_subnetwork.run.id
        }
        egress = local.egress
      }

      containers {
        image   = var.demo_seed_image
        command = ["node", "packages/db/seed/demo.ts"]
        args    = ["reset"]

        resources {
          limits = { cpu = "1", memory = "1Gi" }
        }

        dynamic "env" {
          for_each = merge(
            local.plain_env.demo_reset,
            { for name, mount in local.demo_reset_mounts : mount.env => "/run/secrets/${name}/value" },
          )
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "volume_mounts" {
          for_each = local.demo_reset_mounts
          content {
            name       = volume_mounts.key
            mount_path = "/run/secrets/${volume_mounts.key}"
          }
        }
      }

      dynamic "volumes" {
        for_each = local.demo_reset_mounts
        content {
          name = volumes.key
          secret {
            secret = google_secret_manager_secret.secret[volumes.key].secret_id
            items {
              version = volumes.value.version
              path    = "value"
            }
          }
        }
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.reader,
    google_secret_manager_secret_iam_member.demo_reset_bank_details,
  ]
}

# Cloud Scheduler starts the reset as its own account, which may run that
# job and nothing else.
resource "google_service_account" "demo_reset_scheduler" {
  count = length(google_cloud_run_v2_job.demo_reset) == 1 && var.reset_schedule != null ? 1 : 0

  account_id   = "${local.name}-reset-clock"
  display_name = "demo reset schedule"
  description  = "Runs the demo-reset job on its schedule, and nothing else."

  depends_on = [google_project_service.api]
}

resource "google_cloud_run_v2_job_iam_member" "demo_reset_scheduler" {
  count = length(google_service_account.demo_reset_scheduler)

  name     = google_cloud_run_v2_job.demo_reset[0].name
  location = google_cloud_run_v2_job.demo_reset[0].location
  role     = "roles/run.invoker"
  member   = google_service_account.demo_reset_scheduler[0].member
}

resource "google_cloud_scheduler_job" "demo_reset" {
  count = length(google_service_account.demo_reset_scheduler)

  name      = "${local.name}-demo-reset"
  region    = local.region
  schedule  = var.reset_schedule
  time_zone = "Europe/London"

  retry_config {
    retry_count = 0
  }

  http_target {
    http_method = "POST"
    uri         = "https://run.googleapis.com/v2/${google_cloud_run_v2_job.demo_reset[0].id}:run"

    oauth_token {
      service_account_email = google_service_account.demo_reset_scheduler[0].email
    }
  }

  depends_on = [google_cloud_run_v2_job_iam_member.demo_reset_scheduler]
}

# The worker pool became optional with var.demo; a cell made before keeps it.
moved {
  from = google_cloud_run_v2_worker_pool.worker
  to   = google_cloud_run_v2_worker_pool.worker[0]
}
