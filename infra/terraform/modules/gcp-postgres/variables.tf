# SPDX-License-Identifier: AGPL-3.0-or-later

variable "project" {
  description = "Project id, for the operators' login condition."
  type        = string
}

variable "name" {
  description = "Name prefix, tps-<environment>-<cell>."
  type        = string
}

variable "region" {
  description = "Region of the instance and its backups."
  type        = string
}

variable "network" {
  description = "Id of the network with private services access."
  type        = string
}

variable "tier" {
  description = "Cloud SQL machine tier."
  type        = string
}

variable "labels" {
  description = "Labels for the instance, which the provider's default labels do not reach."
  type        = map(string)
}

variable "operators_group" {
  description = "Email of the Google group, or with operators_kind user the one person, who runs the roles script and migrations."
  type        = string
}

variable "operators_kind" {
  description = "group for a Google group, or user for one Google account, in a project with no Cloud Identity groups."
  type        = string
  default     = "group"

  validation {
    condition     = contains(["group", "user"], var.operators_kind)
    error_message = "operators_kind must be group or user."
  }
}

variable "admin_service_account" {
  description = "Email of the service account the roles-script job runs as, which logs in as the admin role. Null for none."
  type        = string
  default     = null
}

variable "availability_type" {
  description = "REGIONAL, a standby in a second zone, for staging and production; ZONAL for a demo."
  type        = string
  default     = "REGIONAL"

  validation {
    condition     = contains(["REGIONAL", "ZONAL"], var.availability_type)
    error_message = "availability_type must be REGIONAL or ZONAL."
  }
}

variable "retained_backups" {
  description = "Daily backups kept: 35 as ADR 0011 sets them; fewer only for a demo on synthetic data."
  type        = number
  default     = 35
}

variable "point_in_time_recovery" {
  description = "Point-in-time recovery, as ADR 0011 sets it; off only for a demo on synthetic data."
  type        = bool
  default     = true
}

variable "backups" {
  description = "Daily backups, as ADR 0011 sets them; off only for a demo on synthetic data that is wiped routinely."
  type        = bool
  default     = true
}

variable "max_connections" {
  description = "The max_connections flag, or null for the tier's default. A demo on db-f1-micro needs more than its 25."
  type        = number
  default     = null
}

variable "max_locks_per_transaction" {
  description = "The max_locks_per_transaction flag, or null for PostgreSQL's 64. A demo that is wiped routinely sets it."
  type        = number
  default     = null
}
