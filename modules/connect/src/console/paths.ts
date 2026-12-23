// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of connect's pages, inside the funder's address.

export const INTEGRATIONS_PATH = '/integrations';

/**
 * Where an agent sends a member's browser to approve it. The server's
 * discovery document names this page (ADR 0056), so the two must agree.
 */
export const AUTHORISE_PATH = '/integrations/authorise';

/** The changes agents have proposed, and one of them (ADR 0082). */
export const PROPOSALS_PATH = '/integrations/proposals';
export const PROPOSAL_SETTINGS_PATH = '/integrations/proposal-settings';
export const proposalPath = (proposalId: string) => `${PROPOSALS_PATH}/${proposalId}`;

export const deliveriesPath = (webhookId: string) =>
  `/integrations/webhooks/${webhookId}/deliveries`;
