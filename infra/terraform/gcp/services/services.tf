# SPDX-License-Identifier: AGPL-3.0-or-later
#
# api, console and portal, from the release images by digest, each as its own
# service account, with all their traffic leaving through the cell's VPC.
# They take traffic only from the load balancer (ADR 0030) and have no
# run.app address. No one is granted run.invoker here: the edge root adds the
# load balancer and the public invoker binding it needs, so applying this
# root makes nothing reachable.
#
# A demo (var.demo) has no load balancer and no api service: console and
# portal each answer on their run.app address, with the API beside the web
# server in the same instance and the worker beside the console's. Each runs
# at most one instance, and none when idle unless var.always_on names it.
# Nothing is reachable until
# var.public turns off Cloud Run's invoker check, rather than granting
# allUsers, which an organisation's domain restricted sharing refuses.

resource "google_cloud_run_v2_service" "service" {
  for_each = local.services

  name                 = "${local.name}-${each.key}"
  location             = local.region
  ingress              = var.demo ? "INGRESS_TRAFFIC_ALL" : "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  default_uri_disabled = !var.demo
  invoker_iam_disabled = var.demo && var.public

  template {
    service_account = google_service_account.workload[var.demo ? "api" : each.key].email
    timeout         = each.value.timeout

    scaling {
      min_instance_count = contains(var.always_on, each.key) ? 1 : 0
      max_instance_count = var.demo ? 1 : 4
    }

    vpc_access {
      network_interfaces {
        network    = data.google_compute_network.vpc.id
        subnetwork = data.google_compute_subnetwork.run.id
      }
      egress = local.egress
    }

    containers {
      name  = var.demo ? "web" : null
      image = each.value.image
      args  = each.value.args
      # Cloud Run waits only for containers with a startup probe: the API.
      depends_on = [for name in keys(local.sidecars[each.key]) : name if name == "api"]

      ports {
        container_port = each.value.port
      }

      resources {
        limits = { cpu = "1", memory = each.value.memory }
        # Billed only while it answers. In a demo the worker beside the
        # console's API then works only while somebody is using the console.
        cpu_idle = true
        # A demo starts an instance for its first visitor, who waits for it.
        startup_cpu_boost = var.demo
      }

      dynamic "env" {
        for_each = local.env[each.key]
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "volume_mounts" {
        for_each = local.mounts[each.key]
        content {
          name       = volume_mounts.key
          mount_path = "/run/secrets/${volume_mounts.key}"
        }
      }
    }

    # The demo's API and worker, from the API's image, each with its own
    # settings and secrets. The web server starts once the API answers.
    dynamic "containers" {
      for_each = local.sidecars[each.key]
      content {
        name  = containers.key
        image = var.images.api
        args  = containers.value.args

        resources {
          limits            = { cpu = "1", memory = containers.value.memory }
          cpu_idle          = true
          startup_cpu_boost = var.demo
        }

        dynamic "startup_probe" {
          for_each = containers.key == "api" ? [1] : []
          content {
            period_seconds    = 2
            failure_threshold = 60
            http_get {
              path = "/health"
              port = 3000
            }
          }
        }

        dynamic "env" {
          for_each = local.env[containers.key]
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "volume_mounts" {
          for_each = local.mounts[containers.key]
          content {
            name       = volume_mounts.key
            mount_path = "/run/secrets/${volume_mounts.key}"
          }
        }
      }
    }

    dynamic "volumes" {
      for_each = local.service_mounts[each.key]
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

  lifecycle {
    precondition {
      condition     = var.demo || (var.console_origin != null && var.portal_origin != null && var.api_trust_proxy != null)
      error_message = "console_origin, portal_origin and api_trust_proxy are needed unless demo is set."
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

# Asks for a service's page now and then (var.keep_awake), as any visitor
# would, so its instance is still running when a real one comes. The page is
# the API's, so its database connections, and the worker's, get a turn too.
resource "google_cloud_scheduler_job" "keep_awake" {
  for_each = var.keep_awake

  name             = "${local.name}-keep-awake-${each.key}"
  region           = local.region
  schedule         = each.value
  time_zone        = "Europe/London"
  attempt_deadline = "60s"

  retry_config {
    retry_count = 0
  }

  http_target {
    http_method = "GET"
    uri         = "${local.origin[each.key]}${var.personas ? "/api/auth/demo/personas" : "/"}"
  }

  depends_on = [google_project_service.api, google_cloud_run_v2_service.service]
}

# The demo's own host names (var.domains), each mapped to its service with a
# certificate Google issues once the host's CNAME points at
# ghs.googlehosted.com. The project's owner must first have verified the
# domain in Search Console. Cloud Run offers this only in some regions, and
# calls it a preview: fine for a demo, not for staging or production.
resource "google_cloud_run_domain_mapping" "demo" {
  for_each = var.domains == null ? {} : { for app, host in var.domains : app => host if var.demo }

  name     = each.value
  location = local.region

  metadata {
    namespace = var.project
  }

  spec {
    route_name = google_cloud_run_v2_service.service[each.key].name
  }

  lifecycle {
    precondition {
      condition = contains([
        "asia-east1", "asia-northeast1", "asia-southeast1", "europe-north1", "europe-west1",
        "europe-west4", "us-central1", "us-east1", "us-east4", "us-west1",
      ], local.region)
      error_message = "Cloud Run maps domains only in some regions, not ${local.region}: set region, such as europe-west1."
    }
  }
}
