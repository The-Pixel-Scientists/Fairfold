// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The single sign-on settings page's address, inside the funder's address.

export const SSO_PATH = '/settings/sso';

/**
 * Whether Settings links to the page. The API does not serve single sign-on
 * yet, neither the settings nor the sign-in, so the link stays out until it
 * does: an administrator would only follow it to a page that cannot load.
 */
export const SSO_SERVED: boolean = false;
