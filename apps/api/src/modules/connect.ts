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
//
// The worker's three jobs send the webhooks: the outbox consumer, one
// attempt at one delivery, and the daily sweep. A send goes out through the
// outbound dispatcher, and a webhook switched off after three days of
// failures is audited with the job as its actor.

import { DELIVERY_TIMEOUT_MS, connectRoutes as routes } from '@pixel-scientists/connect/contracts';
import {
  connectHandlers,
  connectSubjectRules,
  deliveryJobs,
  tokenHandlers,
  type ListedEvent,
} from '@pixel-scientists/connect/server';
import { defineQueue, JobError, sendJob, type JobContext } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { definedEvents } from '@pixel-scientists/domain/events';
import { clientGrantable } from '@pixel-scientists/domain/platform';

import { z } from 'zod';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { recordAudit } from '../audit/writer.ts';
import { ApiError } from '../problems.ts';
import { route } from '../routes/register.ts';
import { webhooksQueue } from '../worker/outbox/consumers.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { postWebhook } from './connect-post.ts';
import {
  makeCredential,
  makeSigningSecret,
  openSigningSecret,
  readCredential,
  signMessage,
  signingKeys,
} from './connect-secrets.ts';
import type { ModuleFactory } from './types.ts';

/** One attempt at one delivery (migration 0185). Its job carries the delivery's id only. */
export const webhookSendQueue = defineQueue(
  'connect.webhook_send',
  'tenant',
  z.strictObject({ deliveryId: idSchema }),
);

/** One tenant's daily sweep of run-out tokens and old delivery rows. `slot` is the fan-out job's id. */
export const sweepQueue = defineQueue(
  'connect.sweep',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** What the delivery jobs keep of the running job: its id, for the audit trail, and its context, for follow-on sends. */
interface Running {
  readonly id: string;
  readonly context: JobContext;
}

export const connectComposition: ModuleFactory = ({
  database,
  platform,
  jobs,
  outbound,
  settings,
}) => {
  const signing = settings.connect === undefined ? undefined : signingKeys(settings.connect.secret);
  // Only the events an API client could ever be sent: those whose read permission a client may hold.
  const events = (): ListedEvent[] =>
    definedEvents()
      .filter(({ read }) => clientGrantable(read))
      .map(({ name, read }) => ({ name, read }));
  const handlers = connectHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    newClientSecret: (tenantId) => makeCredential('secret', tenantId),
    newSigningSecret:
      signing === undefined ? undefined : (place) => makeSigningSecret(signing, place),
    events,
    queueSend: async (tx, context, deliveryId) => {
      await sendJob(
        tx,
        webhookSendQueue,
        { deliveryId },
        { sender: jobs, requestId: context.requestId, causingUserId: null },
      );
    },
  });

  const tokens = tokenHandlers({
    readClientSecret: (value) => readCredential('secret', value),
    newToken: (tenantId) => makeCredential('token', tenantId),
    // The secret names its tenant; the transaction there only looks the secret's own hash up.
    inTenant: (tenantId, work) => database.inTenant(trustedTenantId(tenantId), work),
    refuse: () => new ApiError(401, undefined, { reason: 'bad_client_credentials' }),
    now: () => new Date(),
  });

  const delivery = deliveryJobs<Running>({
    events,
    post: (request) => postWebhook(outbound.fetch, request, DELIVERY_TIMEOUT_MS),
    sign:
      signing === undefined
        ? undefined
        : ({ tenantId, webhookId, sealed, keyVersion, id, timestamp, body }) =>
            signMessage(
              openSigningSecret(signing, { tenantId, webhookId }, sealed, keyVersion),
              id,
              timestamp,
              body,
            ),
    queueSend: async (tx, job, deliveryId, startAfter) => {
      await sendJob(
        tx,
        webhookSendQueue,
        { deliveryId },
        job.context,
        startAfter === undefined ? {} : { startAfter },
      );
    },
    audit: (tx, job, event) =>
      recordAudit(
        tx,
        { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
        event,
      ),
    notSetUp: () => new JobError('precondition_failed'),
    now: () => new Date(),
  });
  const onEvent: ModuleJob<(typeof webhooksQueue)['data']> = {
    queue: webhooksQueue,
    handler: (trx, job) => delivery.onEvent(trx, job, job.data),
  };
  const send: ModuleJob<(typeof webhookSendQueue)['data']> = {
    queue: webhookSendQueue,
    handler: (trx, job) => delivery.send(trx, job, job.data),
  };
  const sweep: ModuleJob<(typeof sweepQueue)['data']> = {
    queue: sweepQueue,
    handler: (trx) => delivery.sweep(trx),
  };
  // Each handler is typed to its own queue's payload, which the worker parses before it runs one.
  const moduleJobs = [onEvent, send, sweep] as readonly ModuleJob[];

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
      route(routes.issueClientToken, tokens.issueClientToken),
    ],
    jobs: moduleJobs,
    subjectRules: connectSubjectRules,
  };
};
