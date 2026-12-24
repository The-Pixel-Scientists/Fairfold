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

variable "operators_group" {
  description = "Email of the Google group whose members run the roles script and migrations."
  type        = string

  validation {
    condition     = can(regex("^[^@ ]+@[^@ ]+$", var.operators_group))
    error_message = "operators_group must be an email address."
  }
}

variable "tier" {
  description = "Cloud SQL machine tier."
  type        = string
  default     = "db-custom-1-3840"
}

variable "operators_kind" {
  description = "group for a Google group, or user for one Google account, in a project with no Cloud Identity groups."
  type        = string
  default     = "group"
}

variable "availability_type" {
  description = "REGIONAL for staging and production; ZONAL, with no standby, for a demo."
  type        = string
  default     = "REGIONAL"
}

variable "retained_backups" {
  description = "Daily backups kept: 35 (ADR 0011) for staging and production; fewer for a demo."
  type        = number
  default     = 35
}

variable "point_in_time_recovery" {
  description = "Point-in-time recovery (ADR 0011); off only for a demo on synthetic data."
  type        = bool
  default     = true
}

variable "backups" {
  description = "Daily backups (ADR 0011): on for staging and production; off for a demo that is wiped routinely."
  type        = bool
  default     = true
}

variable "max_connections" {
  description = "The max_connections flag, or null for the tier's default; a demo on db-f1-micro sets it."
  type        = number
  default     = null
}

variable "max_locks_per_transaction" {
  description = "The max_locks_per_transaction flag, or null for PostgreSQL's 64; a demo that is wiped routinely sets it."
  type        = number
  default     = null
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
