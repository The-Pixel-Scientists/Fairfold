# SPDX-License-Identifier: AGPL-3.0-or-later
#
# What each workload is given: plain settings, and the NAME_FILE path of
# each secret it mounts, one directory per secret (secrets.tf). Cloud Run
# sets only PORT and K_* or CLOUD_RUN_* variables of its own, none of them
# TPS_* or a proxy variable, which the API and worker refuse (ADR 0010).

locals {
  # Cloud SQL's admin role is not a superuser and has no BYPASSRLS, so it
  # cannot give backup_reader the exemption ADR 0011 needs. Cloud SQL's own
  # daily backups and point-in-time recovery are this cell's backups (ADR
  # 0011, decided 11 December 2026), so the backup role is switched off in
  # every cell, as it always was in a demo.
  admin_env = {
    TPS_DB_ADMIN_MODE = "managed"
    TPS_DB_SUPERUSER  = trimsuffix(data.google_service_account.db_admin.email, ".gserviceaccount.com")
    TPS_DB_BACKUPS    = "off"
  }

  database_env = {
    TPS_DB_HOST = local.db_host
    TPS_DB_PORT = "5432"
    TPS_DB_NAME = var.db_name
    TPS_DB_TLS  = "verify-full"
  }

  # Path-style requests to Cloud Storage's S3-compatible API (storage.tf).
  files_env = merge(local.scanner_env, {
    TPS_STORAGE_ENDPOINT              = "https://storage.googleapis.com"
    TPS_STORAGE_REGION                = "auto"
    TPS_STORAGE_BUCKET                = google_storage_bucket.files.name
    TPS_STORAGE_WRITE_ACCESS_KEY_ID   = google_storage_hmac_key.files["write"].access_id
    TPS_STORAGE_READ_ACCESS_KEY_ID    = google_storage_hmac_key.files["read"].access_id
    TPS_STORAGE_SCANNER_ACCESS_KEY_ID = google_storage_hmac_key.files["scanner"].access_id
    TPS_FILES_MAX_STORES              = "4"
  })

  # A demo may have no scanner (ADR 0094). The address is still given, one
  # nothing answers on: a release from before TPS_SCANNER asks for it, and
  # with it refuses each file, where one that knows the setting ignores it.
  scanner_env = merge(var.clamd == null ? { TPS_SCANNER = "off" } : {}, {
    TPS_CLAMD_HOST = var.clamd == null ? "127.0.0.1" : var.clamd.host
    TPS_CLAMD_PORT = var.clamd == null ? "3310" : tostring(var.clamd.port)
    # ADR 0047: how long one request waits for a scan. Larger files wait longer, in the worker (ADR 0065).
    TPS_CLAMD_TIMEOUT_MS = "25000"
  })

  smtp_env = {
    TPS_SMTP_HOST = var.smtp.host
    TPS_SMTP_PORT = tostring(var.smtp.port)
    TPS_SMTP_TLS  = var.smtp.tls
    TPS_SMTP_USER = var.smtp.user
    TPS_SMTP_FROM = var.smtp.from
    # A cell's relay is real: mail to the seeds' reserved test domains could
    # only bounce, and every bounce counts against the sending domain.
    TPS_SMTP_SKIP_TEST_DOMAINS = "1"
  }

  # The charity registers with an address (ADR 0031); one left empty is off.
  charity_register_env = { for name, url in {
    TPS_OSCR_REGISTER_URL        = var.charity_register_urls.oscr
    TPS_OSCR_FORMER_REGISTER_URL = var.charity_register_urls.oscr_former
    TPS_CCNI_REGISTER_URL        = var.charity_register_urls.ccni
  } : name => url if url != "" }

  plain_env = {
    # A demo's API runs beside its web server, which alone it trusts to name
    # the client (scripts/web-server.ts, --front-end). It listens on every
    # address because Cloud Run probes a sidecar on the instance's address,
    # not loopback; only the web server's port is reachable from outside.
    api = merge(local.database_env, local.files_env, local.smtp_env, {
      TPS_API_HOST            = "0.0.0.0"
      TPS_API_PORT            = "3000"
      TPS_API_TRUST_PROXY     = var.demo ? "127.0.0.1/32" : var.api_trust_proxy
      TPS_CONSOLE_ORIGIN      = local.origin.console
      TPS_PORTAL_ORIGIN       = local.origin.portal
      TPS_SUBJECT_KEK_VERSION = "1"
    }, var.personas ? { TPS_DEMO = "1" } : {})
    worker = merge(local.database_env, local.files_env, local.smtp_env, {
      TPS_CONSOLE_ORIGIN                = local.origin.console
      TPS_PORTAL_ORIGIN                 = local.origin.portal
      TPS_SUBJECT_KEK_VERSION           = "1"
      TPS_STORAGE_REMOVAL_ACCESS_KEY_ID = google_storage_hmac_key.files["removal"].access_id
      }, var.sanctions_list_url == "" ? {} : { TPS_SANCTIONS_LIST_URL = var.sanctions_list_url }, local.charity_register_env,
      length(var.open_grants_sources) == 0 ? {} : {
        # An unset first date is left out, as the worker takes no null.
        TPS_OPEN_GRANTS_SOURCES = jsonencode([
          for source in var.open_grants_sources : { for name, value in source : name => value if value != null }
        ])
    })
    # The migrate job checks the roles as the roles script left them, so it
    # names the admin role too.
    migrate = merge(local.database_env, local.admin_env)
    # The demo seed's reset, as migrator, into a database it marked (ADR 0005).
    demo_reset = merge(local.database_env, local.admin_env, { TPS_DEMO = "1" })
    # The roles script, as the admin role in managed mode; the job reads the
    # role's password, an access token, when it starts (jobs.tf).
    prepare = merge(local.database_env, local.admin_env)
    operator = merge(local.database_env, local.smtp_env, {
      TPS_CONSOLE_ORIGIN = local.origin.console
    })
    console = {}
    portal  = {}
  }

  # The secrets each workload mounts, one directory each, and every variable
  # it is given, the secrets' NAME_FILE paths included.
  mounts = {
    for workload in local.workloads : workload => {
      for name, secret in local.secrets : name => {
        env     = secret.env
        version = lookup(local.secret_versions, name, "latest")
      } if contains(secret.readers, workload)
    }
  }
  env = {
    for workload in local.workloads : workload => merge(
      local.plain_env[workload],
      { for name, mount in local.mounts[workload] : mount.env => "/run/secrets/${name}/value" },
    )
  }

  # The web servers' own /api/ forwarding is left off: the load balancer
  # sends /api/ to the API (ADR 0030). In a demo there is no load balancer,
  # and each web server forwards /api/ to the API beside it.
  web_args = concat(
    ["node", "web-server.ts", "--root", "dist", "--host", "0.0.0.0", "--port", "8080"],
    var.demo ? ["--api", "http://127.0.0.1:3000", "--front-end"] : [],
  )

  # The API's request timeout is the proxy's, 150 seconds (ADR 0030); the
  # web apps keep Cloud Run's default, except in a demo, where they carry
  # the API's requests.
  services = merge(
    var.demo ? {} : {
      api = { image = var.images.api, port = 3000, memory = "1Gi", args = null, timeout = "150s" }
    },
    {
      console = { image = var.images.console, port = 8080, memory = var.demo ? "256Mi" : "512Mi", args = local.web_args, timeout = var.demo ? "150s" : null }
      portal  = { image = var.images.portal, port = 8080, memory = var.demo ? "256Mi" : "512Mi", args = local.web_args, timeout = var.demo ? "150s" : null }
    },
  )
  # The containers beside each demo service's web server: the API in both,
  # and the worker in the console's, all running as the API's account
  # (secrets.tf). The worker has no port; it runs while the console has an
  # instance, whose CPU stays on for it between requests.
  sidecar = {
    api    = { args = null, memory = "768Mi" }
    worker = { args = ["node", "apps/api/src/worker.ts"], memory = var.worker_memory }
  }
  sidecars = {
    console = { for name, sidecar in local.sidecar : name => sidecar if var.demo }
    portal  = { for name, sidecar in local.sidecar : name => sidecar if var.demo && name == "api" }
    api     = {}
  }

  # What each service mounts: its own secrets, or in a demo its sidecars'.
  service_mounts = {
    for service in keys(local.services) : service => merge(concat(
      [local.mounts[service]],
      [for sidecar in keys(local.sidecars[service]) : local.mounts[sidecar]],
    )...)
  }
}
