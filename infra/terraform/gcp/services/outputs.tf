# SPDX-License-Identifier: AGPL-3.0-or-later

output "console_origin" {
  description = "Where the console is served: the given origin, or a demo's run.app address."
  value       = local.origin.console
}

output "portal_origin" {
  description = "Where the portal is served: the given origin, or a demo's run.app address."
  value       = local.origin.portal
}

output "dns_records" {
  description = "The records each demo domain needs at its DNS host, once its mapping exists."
  value = {
    for app, mapping in google_cloud_run_domain_mapping.demo : app => [
      for record in mapping.status[0].resource_records : "${record.name} ${record.type} ${record.rrdata}"
    ]
  }
}
