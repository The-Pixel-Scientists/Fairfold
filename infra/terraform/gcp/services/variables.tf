# SPDX-License-Identifier: AGPL-3.0-or-later

variable "project" {
  description = "Google Cloud project id for this environment and cell."
  type        = string
}

variable "environment" {
  description = "Deployment environment."
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "cell" {
  description = "Jurisdiction the deployment serves (ADR 0012)."
  type        = string

  validation {
    condition     = contains(["uk"], var.cell)
    error_message = "cell must be uk."
  }
}

variable "images" {
  description = "Release image of each workload, by digest: api (the API, worker and migrate job), console and portal."
  type = object({
    api     = string
    console = string
    portal  = string
  })

  validation {
    condition = alltrue([
      for image in values(var.images) : can(regex("^[a-z0-9.-]+(/[a-z0-9._-]+)+@sha256:[0-9a-f]{64}$", image))
    ])
    error_message = "Each image must be a reference by digest, registry/path@sha256:<64 hex digits>, never a tag."
  }
}

variable "console_origin" {
  description = "Origin the console is served from, for TPS_CONSOLE_ORIGIN. A demo leaves it out: its run.app address is used."
  type        = string
  default     = null

  validation {
    condition     = var.console_origin == null || can(regex("^https://[a-z0-9.-]+$", var.console_origin))
    error_message = "console_origin must be https://<host>, with no port or path."
  }
}

variable "portal_origin" {
  description = "Origin the portal is served from, for TPS_PORTAL_ORIGIN. A demo leaves it out: its run.app address is used."
  type        = string
  default     = null

  validation {
    condition     = var.portal_origin == null || can(regex("^https://[a-z0-9.-]+$", var.portal_origin))
    error_message = "portal_origin must be https://<host>, with no port or path."
  }
}

variable "api_trust_proxy" {
  description = "TPS_API_TRUST_PROXY: the load balancer's addresses and Google's front-end ranges (ADR 0030). A demo leaves it out: its API trusts only the web server beside it."
  type        = string
  default     = null
}

variable "demo" {
  description = <<-EOT
    The demo layout, for synthetic data only: no load balancer, and console
    and portal each a public-facing run.app service that runs the API beside
    the web server (the console the worker too), scaling to zero. Only
    private traffic goes through the VPC, so the network root needs no NAT.
    The release pipeline cannot promote into it; the demo script applies
    each release (infra/terraform/demo).
  EOT
  type        = bool
  default     = false

  validation {
    condition     = !var.demo || var.environment == "staging"
    error_message = "demo is for a staging project only, never production."
  }
}

variable "public" {
  description = "With demo, lets anyone on the internet reach the console and portal. Off until the demo is ready to show."
  type        = bool
  default     = false

  validation {
    condition     = !var.public || var.demo
    error_message = "public is for the demo layout only; otherwise the edge root opens the cell."
  }
}

variable "always_on" {
  description = "With demo, the services that keep one instance running at all times, so nobody waits for a start: console, portal or both. It costs money all month (infra/terraform/demo)."
  type        = set(string)
  default     = []

  validation {
    condition     = length(setsubtract(var.always_on, ["console", "portal"])) == 0 && (var.demo || length(var.always_on) == 0)
    error_message = "always_on may name console and portal, and needs the demo layout."
  }
}

variable "keep_awake" {
  description = "With a public demo, when Cloud Scheduler asks a service for its first page so that its instance does not stop, by service, as cron in Europe/London, such as { portal = \"*/5 * * * *\" }. Cloud Run may still stop one: always_on is the promise."
  type        = map(string)
  default     = {}

  validation {
    condition     = length(setsubtract(keys(var.keep_awake), ["console", "portal"])) == 0 && (var.public || length(var.keep_awake) == 0)
    error_message = "keep_awake may name console and portal, and needs a public demo."
  }
}

variable "personas" {
  description = "With demo, TPS_DEMO=1 on the API: one-click sign-in as the demo seed's personas. The API refuses it unless the demo seed made its database."
  type        = bool
  default     = false

  validation {
    condition     = !var.personas || var.demo
    error_message = "personas needs the demo layout."
  }
}

variable "demo_seed_image" {
  description = "With personas, the demo seed image by digest (infra/docker/demo.Dockerfile), for the demo-reset job; null for no job. Never a release image (ADR 0005)."
  type        = string
  default     = null

  validation {
    condition     = var.demo_seed_image == null || can(regex("^[a-z0-9.-]+(/[a-z0-9._-]+)+@sha256:[0-9a-f]{64}$", var.demo_seed_image))
    error_message = "demo_seed_image must be a reference by digest, registry/path@sha256:<64 hex digits>, never a tag."
  }
}

variable "reset_schedule" {
  description = "With a demo-reset job, when Cloud Scheduler runs it, as cron in Europe/London, such as \"0 3 * * *\"; null to run it only by hand."
  type        = string
  default     = null
}

variable "db_name" {
  description = "Database the roles script created, for TPS_DB_NAME."
  type        = string
  default     = "tps"
}

variable "clamd" {
  description = "The virus scanner the API and worker reach (ADR 0047): host and port, the scanner root's clamd output. null, for a demo only, runs with no scanner, so nobody can add a file (ADR 0094)."
  type = object({
    host = string
    port = number
  })

  validation {
    condition     = var.clamd != null || var.demo
    error_message = "clamd is needed unless demo is set: only a demo may run with no virus scanner."
  }
}

variable "smtp" {
  description = "The in-jurisdiction mail relay (ADR 0012). Its password is the smtp-password secret."
  type = object({
    host = string
    port = number
    tls  = string
    user = string
    from = string
  })

  validation {
    condition     = contains(["starttls", "tls"], var.smtp.tls)
    error_message = "smtp.tls must be starttls or tls: mail leaves the cell encrypted."
  }
}

variable "sanctions_list_url" {
  description = "The UK Sanctions List CSV link from GOV.UK, which the worker downloads each morning (ADR 0031). Empty: no list, and every screening run says so."
  type        = string
  default     = ""

  validation {
    condition     = var.sanctions_list_url == "" || startswith(var.sanctions_list_url, "https://")
    error_message = "sanctions_list_url must be an https address, or empty."
  }
}

variable "charity_register_urls" {
  description = "The charity register downloads the worker reads each morning (ADR 0031): Scotland's register, its former charities, and Northern Ireland's. Empty: no lookups on that register."
  type = object({
    oscr        = optional(string, "")
    oscr_former = optional(string, "")
    ccni        = optional(string, "")
  })
  default = {}

  validation {
    condition     = alltrue([for url in values(var.charity_register_urls) : url == "" || startswith(url, "https://")])
    error_message = "Each of charity_register_urls must be an https address, or empty."
  }
}

variable "open_grants_sources" {
  description = "Where the Funding Map's open grants data comes from, which the worker downloads each morning (ADR 0086). Empty: nothing is fetched."
  type = list(object({
    key        = string
    title      = string
    url        = string
    format     = string
    licence    = string
    licenceUrl = string
    credit     = string
    since      = optional(string)
  }))
  default = []

  validation {
    condition     = alltrue([for source in var.open_grants_sources : startswith(source.url, "https://")])
    error_message = "Each of open_grants_sources needs an https url."
  }
}

variable "worker_memory" {
  description = "Memory of the worker's one instance: 1Gi for staging and production; 512Mi for a demo."
  type        = string
  default     = "1Gi"
}

variable "worker_instances" {
  description = "The worker pool's instances: 1, or 0 to stop background jobs and email. A demo has no worker pool."
  type        = number
  default     = 1

  validation {
    condition     = contains([0, 1], var.worker_instances)
    error_message = "worker_instances must be 1, or 0 to pause."
  }
}

variable "region" {
  description = "A region other than the cell's own (europe-west2 for uk), for a demo on synthetic data only: Cloud Run maps a custom domain in europe-west1, never europe-west2. Every root of the cell must be given the same."
  type        = string
  default     = null

  validation {
    condition     = var.region == null || var.environment == "staging"
    error_message = "Only a staging demo may leave the cell's region; production stays in its jurisdiction (ADR 0012)."
  }
}

variable "domains" {
  description = "With demo, the console's and portal's own host names, such as console.demo.example.org, mapped to their services by Cloud Run; null for the run.app addresses. Cloud Run maps domains only in some regions, europe-west1 among them, so set region too."
  type = object({
    console = string
    portal  = string
  })
  default = null

  validation {
    condition = var.domains == null || (var.demo && alltrue([
      for host in values(var.domains) : can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", host))
    ]))
    error_message = "domains is for the demo layout only, and each must be a host name such as console.demo.example.org."
  }
}
