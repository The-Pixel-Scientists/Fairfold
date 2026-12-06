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
]);

export type ConnectAuditAction = (typeof connectAuditActions)[number];
