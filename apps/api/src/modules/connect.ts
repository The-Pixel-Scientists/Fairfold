// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The connect module's composition (ADR 0016, ADR 0044): the routes for API
// clients, webhooks and the delivery log, built from the platform's
// dependencies. Every handler runs in the request's transaction, so
// row-level security keeps each answer in the caller's tenant, and the
// platform has checked the module switch, the permission and the step-up
// window before it runs.
//
// Signing secrets are sealed under TPS_CONNECT_SECRET. Without it the
// routes still manage clients and webhooks, and making a signing secret or
// re-sending a delivery is refused in plain words.

import { connectRoutes as routes } from '@pixel-scientists/connect/contracts';
import { connectHandlers, connectSubjectRules } from '@pixel-scientists/connect/server';
import { defineQueue, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { definedEvents } from '@pixel-scientists/domain/events';
import { clientGrantable } from '@pixel-scientists/domain/platform';

import { z } from 'zod';

import { route } from '../routes/register.ts';
import { makeCredential, makeSigningSecret, signingKeys } from './connect-secrets.ts';
import type { ModuleFactory } from './types.ts';

/** One attempt at one delivery (migration 0185). Its job carries the delivery's id only. */
export const webhookSendQueue = defineQueue(
  'connect.webhook_send',
  'tenant',
  z.strictObject({ deliveryId: idSchema }),
);

export const connectComposition: ModuleFactory = ({ platform, jobs, settings }) => {
  const signing = settings.connect === undefined ? undefined : signingKeys(settings.connect.secret);
  const handlers = connectHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    newClientSecret: (tenantId) => makeCredential('secret', tenantId),
    newSigningSecret:
      signing === undefined ? undefined : (place) => makeSigningSecret(signing, place),
    // Only the events an API client could ever be sent: those whose read permission a client may hold.
    events: () =>
      definedEvents()
        .filter(({ read }) => clientGrantable(read))
        .map(({ name, read }) => ({ name, read })),
    queueSend: async (tx, context, deliveryId) => {
      await sendJob(
        tx,
        webhookSendQueue,
        { deliveryId },
        { sender: jobs, requestId: context.requestId, causingUserId: null },
        { retryLimit: 0 },
      );
    },
  });

  return {
    routes: [
      route(routes.listClients, handlers.listClients),
      route(routes.getClient, handlers.getClient),
      route(routes.createClient, handlers.createClient, { replay: handlers.replayClient }),
      route(routes.updateClient, handlers.updateClient),
      route(routes.revokeClient, handlers.revokeClient),
      route(routes.createClientSecret, handlers.createClientSecret),
      route(routes.revokeClientSecret, handlers.revokeClientSecret),
      route(routes.listEventTypes, handlers.listEventTypes),
      route(routes.listWebhooks, handlers.listWebhooks),
      route(routes.getWebhook, handlers.getWebhook),
      route(routes.createWebhook, handlers.createWebhook, { replay: handlers.replayWebhook }),
      route(routes.updateWebhook, handlers.updateWebhook),
      route(routes.removeWebhook, handlers.removeWebhook),
      route(routes.rotateWebhookSecret, handlers.rotateWebhookSecret),
      route(routes.listDeliveries, handlers.listDeliveries),
      route(routes.resendDelivery, handlers.resendDelivery),
    ],
    subjectRules: connectSubjectRules,
  };
};
