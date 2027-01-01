// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's routes (ADR 0080). None is marked `outside`, so no API
// client and no agent tool reaches one: what a phone holds goes to the
// member's own phone alone.
//
// - `field.work.use` sets up a phone, takes records out, sends them back,
//   and sees and settles the member's own sends. Each record also needs the
//   owning tool's own permission, which the server checks for its kind.
// - `field.sends.oversee` widens the lists to everyone's sends, in the
//   handlers of the same routes.
// - `field.settings.manage` sets the rules and stops any phone.

import { idSchema } from '@pixel-scientists/domain';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import {
  deviceInputSchema,
  deviceListSchema,
  devicePageSchema,
  deviceQuerySchema,
  fieldOverviewSchema,
  fieldSettingsInputSchema,
  fieldSettingsSchema,
  phoneStateSchema,
  phoneStoppedSchema,
} from './devices.ts';
import {
  packetSchema,
  sendInputSchema,
  settleInputSchema,
  submissionPageSchema,
  submissionQuerySchema,
  submissionSchema,
  takeOutInputSchema,
  workListSchema,
} from './work.ts';

const staff = { audience: 'console', module: 'field', scope: 'tenant' } as const;
const use = { ...staff, permission: 'field.work.use' } as const;
const manage = { ...staff, permission: 'field.settings.manage' } as const;

const device = { params: z.strictObject({ deviceId: idSchema }) } as const;
const packet = { params: z.strictObject({ packetId: idSchema }) } as const;
const submission = { params: z.strictObject({ submissionId: idSchema }) } as const;

export const getFieldOverview = defineRoute({
  ...use,
  method: 'GET',
  path: '/console/field-overview',
  summary: 'What is coming up, what waits to be settled, and the last 12 months of sends',
  responses: { 200: fieldOverviewSchema },
});

export const listWork = defineRoute({
  ...use,
  method: 'GET',
  path: '/console/field-work',
  summary: 'List the records the member may take out on a phone',
  responses: { 200: workListSchema },
});

export const setUpPhone = defineRoute({
  ...use,
  method: 'POST',
  idempotent: true,
  path: '/console/my-phones',
  summary: 'Set up a phone for the member to take records out on',
  body: deviceInputSchema,
  responses: { 201: phoneStateSchema },
});

export const listMyPhones = defineRoute({
  ...use,
  method: 'GET',
  path: '/console/my-phones',
  summary: "List the member's own phones",
  responses: { 200: deviceListSchema },
});

export const checkInPhone = defineRoute({
  ...use,
  ...device,
  method: 'POST',
  path: '/console/my-phones/:deviceId/check-in',
  summary: 'Tell a phone whether it was stopped, and the rules it keeps',
  responses: { 200: phoneStateSchema },
});

/**
 * Needs no session, so that a stopped phone erases itself once its member has
 * been suspended or removed, or lost the permission. The phone's own id, made
 * at random and known to it, is all it takes, and a yes or no is all it gets.
 */
export const isPhoneStopped = defineRoute({
  audience: 'public',
  module: 'field',
  permission: null,
  scope: null,
  method: 'GET',
  path: '/public/tenants/:slug/field-phones/:deviceId',
  summary: 'Tell a phone whether it was stopped',
  params: z.strictObject({ slug: slugSchema, deviceId: idSchema }),
  responses: { 200: phoneStoppedSchema },
});

export const stopMyPhone = defineRoute({
  ...use,
  ...device,
  method: 'POST',
  path: '/console/my-phones/:deviceId/stop',
  summary: "Stop one of the member's own phones, which wipes it when it is next online",
  responses: { 200: deviceListSchema },
});

export const listPhones = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/field-phones',
  summary: 'List every phone set up in the organisation, a page at a time',
  query: deviceQuerySchema,
  responses: { 200: devicePageSchema },
});

export const stopPhone = defineRoute({
  ...manage,
  ...device,
  method: 'POST',
  path: '/console/field-phones/:deviceId/stop',
  summary: 'Stop a phone, which wipes it when it is next online',
  responses: { 204: null },
});

export const takeOut = defineRoute({
  ...use,
  method: 'POST',
  idempotent: true,
  path: '/console/field-packets',
  summary: 'Take a record out on a phone, with what is needed to work without a signal',
  body: takeOutInputSchema,
  responses: { 201: packetSchema },
});

export const removePacket = defineRoute({
  ...use,
  ...packet,
  method: 'POST',
  path: '/console/field-packets/:packetId/remove',
  summary: 'Record that a phone no longer holds a record',
  responses: { 204: null },
});

export const uploadPhoto = defineRoute({
  ...use,
  ...packet,
  method: 'POST',
  idempotent: true,
  path: '/console/field-packets/:packetId/files',
  summary: 'Upload a photo for a record that was taken out, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const sendBack = defineRoute({
  ...use,
  ...packet,
  method: 'POST',
  idempotent: true,
  path: '/console/field-packets/:packetId/submission',
  summary: 'Send back what was changed on the phone, applying it or holding what clashes',
  body: sendInputSchema,
  responses: { 201: submissionSchema },
});

export const listSubmissions = defineRoute({
  ...use,
  method: 'GET',
  path: '/console/field-sends',
  summary: 'List what was sent from phones, newest first, a page at a time',
  query: submissionQuerySchema,
  responses: { 200: submissionPageSchema },
});

export const getSubmission = defineRoute({
  ...use,
  ...submission,
  method: 'GET',
  path: '/console/field-sends/:submissionId',
  summary: 'Read one send, with both answers for each clash still waiting',
  responses: { 200: submissionSchema },
});

export const settleSubmission = defineRoute({
  ...use,
  ...submission,
  method: 'POST',
  path: '/console/field-sends/:submissionId/settle',
  summary: 'Settle every clash with the answer to keep, and apply the rest',
  body: settleInputSchema,
  responses: { 200: submissionSchema },
});

export const discardSubmission = defineRoute({
  ...use,
  ...submission,
  method: 'POST',
  path: '/console/field-sends/:submissionId/discard',
  summary: "Leave the record as it is and delete the phone's waiting answers",
  responses: { 200: submissionSchema },
});

export const getFieldSettings = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/field-settings',
  summary: 'Read what phones may hold and for how long',
  responses: { 200: fieldSettingsSchema },
});

export const setFieldSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/field-settings',
  summary: 'Change what phones may hold and for how long',
  body: fieldSettingsInputSchema,
  responses: { 200: fieldSettingsSchema },
});

export const fieldRoutes = {
  getFieldOverview,
  listWork,
  setUpPhone,
  listMyPhones,
  checkInPhone,
  isPhoneStopped,
  stopMyPhone,
  listPhones,
  stopPhone,
  takeOut,
  removePacket,
  uploadPhoto,
  sendBack,
  listSubmissions,
  getSubmission,
  settleSubmission,
  discardSubmission,
  getFieldSettings,
  setFieldSettings,
} as const;
