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
# at most one instance and none when idle. Nothing is reachable until
# var.public grants the public invoker binding at the end of this file.

resource "google_cloud_run_v2_service" "service" {
  for_each = local.services

  name                 = "${local.name}-${each.key}"
  location             = local.region
  ingress              = var.demo ? "INGRESS_TRAFFIC_ALL" : "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  default_uri_disabled = !var.demo

  template {
    service_account = google_service_account.workload[var.demo ? "api" : each.key].email
    timeout         = each.value.timeout

    scaling {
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
      name       = var.demo ? "web" : null
      image      = each.value.image
      args       = each.value.args
      depends_on = keys(local.sidecars[each.key])

      ports {
        container_port = each.value.port
      }

      resources {
        limits = { cpu = "1", memory = each.value.memory }
        # The console's worker needs its CPU between requests.
        cpu_idle = !contains(keys(local.sidecars[each.key]), "worker")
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
          limits   = { cpu = "1", memory = containers.value.memory }
          cpu_idle = !contains(keys(local.sidecars[each.key]), "worker")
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

# The demo's only way in, and only once var.public is set: Cloud Run's own
# front end, which terminates TLS for the run.app addresses.
resource "google_cloud_run_v2_service_iam_member" "public" {
  for_each = var.demo && var.public ? google_cloud_run_v2_service.service : {}

  name     = each.value.name
  location = each.value.location
  role     = "roles/run.invoker"
  member   = "allUsers"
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
