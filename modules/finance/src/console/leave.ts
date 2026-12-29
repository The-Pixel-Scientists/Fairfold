// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Sends the browser to an accounts package to sign in. The address comes from
 * the server; it is never built from the page's own address.
 */
export function leaveFor(url: string): void {
  window.location.assign(url);
}
