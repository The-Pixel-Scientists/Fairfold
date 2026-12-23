// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each connect audit event is about (ADR 0027): none. A client is
// a program, a webhook is an address and a delivery is an event's id; the
// member who acted is the event's actor, not its subject.

import type { ConnectAuditAction } from '../contracts/index.ts';

const none = { none: 'An API client, a webhook and a delivery name no person.' } as const;

export const connectSubjectRules: Readonly<Record<ConnectAuditAction, typeof none>> = {
  'connect.api_client.created': none,
  'connect.api_client.changed': none,
  'connect.api_client.revoked': none,
  'connect.api_client_secret.created': none,
  'connect.api_client_secret.revoked': none,
  'connect.webhook.created': none,
  'connect.webhook.changed': none,
  'connect.webhook.removed': none,
  'connect.webhook.secret_rotated': none,
  'connect.webhook.disabled': none,
  'connect.webhook_delivery.resent': none,
  'connect.agent_access.changed': none,
  'connect.agent_tool.enabled': none,
  'connect.agent_tool.disabled': none,
  'connect.agent_client.created': none,
  'connect.agent_client.changed': none,
  'connect.agent_client.removed': none,
  'connect.agent_connection.created': none,
  'connect.agent_connection.revoked': none,
  'connect.agent_call.made': none,
  'connect.agent_draft.settled': none,
  'connect.agent_proposal.created': none,
  'connect.agent_proposal.settled': none,
  'connect.agent_proposal_settings.changed': none,
};
