// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of connect's pages, inside the funder's address.

export const INTEGRATIONS_PATH = '/integrations';

/**
 * Where an agent sends a member's browser to approve it. The server's
 * discovery document names this page (ADR 0056), so the two must agree.
 */
export const AUTHORISE_PATH = '/integrations/authorise';

export const deliveriesPath = (webhookId: string) =>
  `/integrations/webhooks/${webhookId}/deliveries`;
