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

variable "region" {
  description = "A region other than the cell's own (europe-west2 for uk), for a demo on synthetic data only: Cloud Run maps a custom domain in europe-west1, never europe-west2. Every root of the cell must be given the same."
  type        = string
  default     = null

  validation {
    condition     = var.region == null || var.environment == "staging"
    error_message = "Only a staging demo may leave the cell's region; production stays in its jurisdiction (ADR 0012)."
  }
}

variable "machine_type" {
  description = "Machine type for ClamAV, which holds its signatures in over 1 GB of memory and twice that while it reloads them."
  type        = string
  default     = "e2-medium"
}

variable "spot" {
  description = "Run as a Spot machine, which Google may stop at any time, for a demo: about a third of the price."
  type        = bool
  default     = false
}

variable "low_memory" {
  description = "Reload signatures in place rather than beside the old set, so ClamAV fits in 2 GB, scanning nothing while it reloads. For e2-small."
  type        = bool
  default     = false
}
