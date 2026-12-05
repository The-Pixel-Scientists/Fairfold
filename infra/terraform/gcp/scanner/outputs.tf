# SPDX-License-Identifier: AGPL-3.0-or-later

output "clamd" {
  description = "Where the API and worker reach clamd: the services root's TF_VAR_clamd."
  value       = { host = google_compute_address.scanner.address, port = 3310 }
}
