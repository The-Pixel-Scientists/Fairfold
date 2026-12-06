// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's routes (ADR 0004): console only, over the whole tenant, each
// under one of the engage permissions. The acting member always comes from
// the session.
//
// - Members who view mailings read them, the lists and segments one can go
//   to, an estimate of who one would reach, and what became of each
//   delivery.
// - Members who write mailings make, change and remove drafts.
// - Members who send mailings queue one for its audience, and cancel one
//   that has not finished. Sending is its own permission, so the member who
//   writes need not be the member who sends.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import {
  audienceEstimateSchema,
  audienceOptionsSchema,
  deliveryPageSchema,
  deliveryQuerySchema,
  mailingInputSchema,
  mailingListSchema,
  mailingSchema,
} from './mailings.ts';

const base = { audience: 'console', module: 'engage', scope: 'tenant' } as const;
const read = { ...base, permission: 'engage.mailings.read' } as const;
const manage = { ...base, permission: 'engage.mailings.manage' } as const;
const send = { ...base, permission: 'engage.mailings.send' } as const;

const mailing = { params: z.strictObject({ mailingId: idSchema }) } as const;

export const listMailings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/mailings',
  summary: 'List mailings, newest first',
  responses: { 200: mailingListSchema },
});

export const listAudienceOptions = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/mailing-audiences',
  summary: 'List the lists and segments a mailing can go to',
  responses: { 200: audienceOptionsSchema },
});

export const getMailing = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId',
  summary: 'Read a mailing with its message and delivery counts',
  responses: { 200: mailingSchema },
});

export const estimateAudience = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId/audience',
  summary: 'Estimate who a mailing would reach now and who the consent check would leave out',
  responses: { 200: audienceEstimateSchema },
});

export const listDeliveries = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId/deliveries',
  summary: "List a mailing's deliveries with what became of each",
  query: deliveryQuerySchema,
  responses: { 200: deliveryPageSchema },
});

export const createMailing = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/mailings',
  summary: 'Make a draft mailing',
  body: mailingInputSchema,
  responses: { 201: mailingSchema },
});

export const updateMailing = defineRoute({
  ...manage,
  ...mailing,
  method: 'PUT',
  path: '/console/mailings/:mailingId',
  summary: 'Change a draft mailing',
  body: mailingInputSchema,
  responses: { 200: mailingSchema },
});

export const removeMailing = defineRoute({
  ...manage,
  ...mailing,
  method: 'DELETE',
  path: '/console/mailings/:mailingId',
  summary: 'Remove a draft mailing',
  responses: { 204: null },
});

export const sendMailing = defineRoute({
  ...send,
  ...mailing,
  method: 'POST',
  path: '/console/mailings/:mailingId/send',
  summary: 'Queue a mailing for everyone in its audience who agreed to its purpose',
  responses: { 200: mailingSchema },
});

export const cancelMailing = defineRoute({
  ...send,
  ...mailing,
  method: 'POST',
  path: '/console/mailings/:mailingId/cancel',
  summary: 'Stop a mailing that has not finished sending',
  responses: { 200: mailingSchema },
});

export const engageRoutes = {
  listMailings,
  listAudienceOptions,
  getMailing,
  estimateAudience,
  listDeliveries,
  createMailing,
  updateMailing,
  removeMailing,
  sendMailing,
  cancelMailing,
} as const;
