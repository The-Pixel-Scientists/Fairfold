// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Sends the browser to an agent's return address. The address comes from
 * the server, which has checked it against the ones an administrator
 * registered; it is never built from the page's own address alone.
 */
export function leaveFor(url: string): void {
  window.location.assign(url);
}
