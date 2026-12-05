# SPDX-License-Identifier: AGPL-3.0-or-later

output "console_origin" {
  description = "Where the console is served: the given origin, or a demo's run.app address."
  value       = local.origin.console
}

output "portal_origin" {
  description = "Where the portal is served: the given origin, or a demo's run.app address."
  value       = local.origin.portal
}
