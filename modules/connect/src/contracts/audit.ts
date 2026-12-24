// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's audit action codes (architecture rule 4, ADR 0044). Events hold
// ids, codes and permission names: never a secret, a token, a web address
// or anything an event or a delivery carried. A client's own reads are
// audited by the routes it calls, with the client as the actor.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const connectAuditActions = defineAuditActions('connect', [
  'connect.api_client.created',
  // The name, the permissions or the ceiling; the event names which.
  'connect.api_client.changed',
  // An administrator looked again at what the client may change, and approved it as it stands.
  'connect.api_client.approved',
  'connect.api_client.revoked',
  'connect.api_client_secret.created',
  'connect.api_client_secret.revoked',
  'connect.webhook.created',
  // The address, the events or whether it is paused; the event names which.
  'connect.webhook.changed',
  'connect.webhook.removed',
  'connect.webhook.secret_rotated',
  // Switched off by the worker after 3 days of failed deliveries.
  'connect.webhook.disabled',
  'connect.webhook_delivery.resent',
  // Agent access switched on or off for the tenant.
  'connect.agent_access.changed',
  'connect.agent_tool.enabled',
  'connect.agent_tool.disabled',
  'connect.agent_client.created',
  // Its limit for each connection changed.
  'connect.agent_client.changed',
  'connect.agent_client.removed',
  // A member let an agent act for them, with the tools named.
  'connect.agent_connection.created',
  // Ended by its member, an administrator or the server; the connection's row says which.
  'connect.agent_connection.revoked',
  // One tool call through a connection; the call's own row holds the tool and the status.
  'connect.agent_call.made',
  // The member used or discarded a draft an agent wrote for them; the draft's row says which.
  'connect.agent_draft.settled',
  // An agent proposed a change to a record, through the connection the event names.
  'connect.agent_proposal.created',
  // Someone read the values in it, which are the record's own.
  'connect.agent_proposal.viewed',
  // A member made, declined or withdrew it, or it ran out; the event names which. The change itself has the record's own event, and one closed by an erasure has the erasure's.
  'connect.agent_proposal.settled',
  // How long a proposal waits and is kept, and whether a second person makes it.
  'connect.agent_proposal_settings.changed',
]);

export type ConnectAuditAction = (typeof connectAuditActions)[number];
