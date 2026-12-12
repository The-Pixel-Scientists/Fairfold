// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The single sign-on settings page's address, inside the funder's address.

export const SSO_PATH = '/settings/sso';

/** Whether Settings links to the page: the API serves OIDC settings and sign-in. */
export const SSO_SERVED: boolean = true;

/**
 * Whether the page offers SAML. The API refuses a SAML provider until it
 * serves SAML sign-in, so the button stays out until then.
 */
export const SAML_SERVED: boolean = false;
