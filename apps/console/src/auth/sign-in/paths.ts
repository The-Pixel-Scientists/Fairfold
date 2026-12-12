// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fixed pages, inside the funder's address, that the single sign-on
// completion routes send the browser to. Neither holds an email or a token.

export const SSO_SIGNING_IN_PATH = '/sign-in/sso';
export const SSO_FAILED_PATH = '/sign-in/sso/failed';
/** Where a step-up through single sign-on lands; it goes back to the page kept before leaving. */
export const SSO_CONFIRMED_PATH = '/sign-in/sso/confirmed';
