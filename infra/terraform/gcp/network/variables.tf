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

variable "nat" {
  description = "Cloud NAT and private DNS for Google's APIs: on for staging and production; off for a demo whose services send only private traffic through the VPC."
  type        = bool
  default     = true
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
