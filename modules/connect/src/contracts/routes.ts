// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's routes (ADR 0004, ADR 0044): console only, over the whole
// tenant. The acting member always comes from the session.
//
// - Members who view integrations read API clients, webhooks, the events a
//   webhook may name and the delivery log.
// - Members who set them up make, change and revoke clients and their
//   secrets, and make, change, remove and re-send webhooks. Every one of
//   these is a new way for data to leave or a change to one, so each needs
//   step-up.
//
// None of these routes is marked `outside`: an API client never manages
// clients or webhooks, its own included.
//
// One route is for the clients themselves: the token route, which needs no
// session. A client sends its id and secret as an OAuth client credentials
// form and gets a token that works for 15 minutes, on the routes other
// modules mark `outside` and under the permissions its administrator chose.

import { idSchema } from '@pixel-scientists/domain';
import {
  clientTokenBodySchema,
  clientTokenSchema,
  defineRoute,
} from '@pixel-scientists/domain/api';
import { z } from 'zod';

import {
  clientInputSchema,
  clientListSchema,
  clientSchema,
  newClientSecretSchema,
} from './clients.ts';
import {
  deliveryPageSchema,
  deliveryQuerySchema,
  deliverySchema,
  eventTypeListSchema,
  webhookInputSchema,
  webhookListSchema,
  webhookSchema,
  webhookSecretSchema,
  webhookUpdateSchema,
} from './webhooks.ts';

const base = { audience: 'console', module: 'connect', scope: 'tenant' } as const;
const read = { ...base, permission: 'connect.clients.read' } as const;
const manage = { ...base, permission: 'connect.clients.manage', stepUp: true } as const;

const client = { params: z.strictObject({ clientId: idSchema }) } as const;
const secret = { params: z.strictObject({ clientId: idSchema, secretId: idSchema }) } as const;
const webhook = { params: z.strictObject({ webhookId: idSchema }) } as const;
const delivery = {
  params: z.strictObject({ webhookId: idSchema, deliveryId: idSchema }),
} as const;

export const listClients = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/api-clients',
  summary: 'List API clients by name, revoked clients last',
  responses: { 200: clientListSchema },
});

export const getClient = defineRoute({
  ...read,
  ...client,
  method: 'GET',
  path: '/console/api-clients/:clientId',
  summary: 'Read an API client with its secrets, never their values',
  responses: { 200: clientSchema },
});

export const createClient = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/api-clients',
  summary: 'Make an API client and choose what it may read',
  body: clientInputSchema,
  responses: { 201: clientSchema },
});

export const updateClient = defineRoute({
  ...manage,
  ...client,
  method: 'PUT',
  path: '/console/api-clients/:clientId',
  summary: "Change an API client's name, what it may read, or its ceiling",
  body: clientInputSchema,
  responses: { 200: clientSchema },
});

export const revokeClient = defineRoute({
  ...manage,
  ...client,
  method: 'POST',
  path: '/console/api-clients/:clientId/revoke',
  summary: 'Revoke an API client at once, with its secrets, tokens and webhooks',
  responses: { 200: clientSchema },
});

export const createClientSecret = defineRoute({
  ...manage,
  ...client,
  method: 'POST',
  path: '/console/api-clients/:clientId/secrets',
  summary: 'Make a secret for an API client and show it once',
  responses: { 200: newClientSecretSchema },
});

export const revokeClientSecret = defineRoute({
  ...manage,
  ...secret,
  method: 'DELETE',
  path: '/console/api-clients/:clientId/secrets/:secretId',
  summary: "Revoke one of an API client's secrets",
  responses: { 204: null },
});

export const listEventTypes = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/webhook-event-types',
  summary: 'List the events a webhook may name, with the permission each needs',
  responses: { 200: eventTypeListSchema },
});

export const listWebhooks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/webhooks',
  summary: 'List webhooks, newest first',
  responses: { 200: webhookListSchema },
});

export const getWebhook = defineRoute({
  ...read,
  ...webhook,
  method: 'GET',
  path: '/console/webhooks/:webhookId',
  summary: 'Read a webhook, never its signing secret',
  responses: { 200: webhookSchema },
});

export const createWebhook = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/webhooks',
  summary: 'Make a webhook for an API client',
  body: webhookInputSchema,
  responses: { 201: webhookSchema },
});

export const updateWebhook = defineRoute({
  ...manage,
  ...webhook,
  method: 'PUT',
  path: '/console/webhooks/:webhookId',
  summary: "Change a webhook's address or events, or pause it or switch it back on",
  body: webhookUpdateSchema,
  responses: { 200: webhookSchema },
});

export const removeWebhook = defineRoute({
  ...manage,
  ...webhook,
  method: 'DELETE',
  path: '/console/webhooks/:webhookId',
  summary: 'Remove a webhook, which then sends nothing',
  responses: { 204: null },
});

export const rotateWebhookSecret = defineRoute({
  ...manage,
  ...webhook,
  method: 'POST',
  path: '/console/webhooks/:webhookId/secret',
  summary: "Make a webhook's signing secret and show it once; the last one signs for 24 hours more",
  responses: { 200: webhookSecretSchema },
});

export const listDeliveries = defineRoute({
  ...read,
  ...webhook,
  method: 'GET',
  path: '/console/webhooks/:webhookId/deliveries',
  summary: "List a webhook's deliveries with their attempts, newest first",
  query: deliveryQuerySchema,
  responses: { 200: deliveryPageSchema },
});

export const resendDelivery = defineRoute({
  ...manage,
  ...delivery,
  method: 'POST',
  path: '/console/webhooks/:webhookId/deliveries/:deliveryId/resend',
  summary: 'Send a delivery again, while its event is still kept',
  responses: { 200: deliverySchema },
});

export const issueClientToken = defineRoute({
  audience: 'public',
  module: 'connect',
  permission: null,
  scope: null,
  method: 'POST',
  path: '/public/oauth/token',
  summary: "Exchange an API client's id and secret for an access token that works for 15 minutes",
  body: clientTokenBodySchema,
  clientToken: true,
  responses: { 200: clientTokenSchema },
});

export const connectRoutes = {
  listClients,
  getClient,
  createClient,
  updateClient,
  revokeClient,
  createClientSecret,
  revokeClientSecret,
  listEventTypes,
  listWebhooks,
  getWebhook,
  createWebhook,
  updateWebhook,
  removeWebhook,
  rotateWebhookSecret,
  listDeliveries,
  resendDelivery,
  issueClientToken,
} as const;
