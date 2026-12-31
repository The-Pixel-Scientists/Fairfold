// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Staff recording that somebody asked not to be contacted (ADR 0033), by
// phone, by letter or through the Fundraising Preference Service. Each
// channel gets one suppression, for one purpose or for all marketing. There
// is no way to take one back here: only the person's own later agreement,
// from their account, lifts it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import {
  consentChannels,
  consentChannelSchema,
  consentPurposeSchema,
  staffSuppressionReasons,
} from './lists.ts';
import { choice, partyMessages, says } from './messages.ts';

export const contactStopInputSchema = z
  .strictObject({
    reason: choice(staffSuppressionReasons, partyMessages.stopReason),
    /** Null for all marketing. */
    purpose: consentPurposeSchema.nullable(),
    channels: z
      .array(consentChannelSchema)
      .min(1, says(partyMessages.stopChannels))
      .max(consentChannels.length),
  })
  .refine(({ reason, purpose }) => reason !== 'fps_request' || purpose === null, {
    ...says(partyMessages.stopFps),
    path: ['purpose'],
  });

export type ContactStopInput = z.infer<typeof contactStopInputSchema>;

/** What somebody agreed to hear about, and what they asked the funder to stop. */
export const contactStopsSchema = z.strictObject({
  /** The funder's purposes, in the order people see them. */
  purposes: z.array(
    z.strictObject({ key: consentPurposeSchema, label: z.string(), archived: z.boolean() }),
  ),
  /** Whether each may be used now, for every purpose and channel the person has chosen about. */
  choices: z.array(
    z.strictObject({
      purpose: consentPurposeSchema,
      purposeLabel: z.string(),
      channel: consentChannelSchema,
      allowed: z.boolean(),
      recordedAt: z.iso.datetime(),
    }),
  ),
  /** Newest first. A bounced address is not here, since the person asked for nothing. */
  stops: z.array(
    z.strictObject({
      id: idSchema,
      channel: consentChannelSchema,
      /** Null for all marketing. */
      purposeLabel: z.string().nullable(),
      reason: z.enum(['unsubscribed', 'complained', ...staffSuppressionReasons]),
      recordedAt: z.iso.datetime(),
    }),
  ),
});

export type ContactStops = z.infer<typeof contactStopsSchema>;

const onePerson = {
  audience: 'console',
  module: 'party',
  scope: 'tenant',
  path: '/console/people/:personId/contact-stops',
  params: z.strictObject({ personId: idSchema }),
} as const;

export const getContactStops = defineRoute({
  ...onePerson,
  permission: 'party.records.read',
  method: 'GET',
  summary: 'Read what a person agreed to hear about, and what they asked you to stop',
  responses: { 200: contactStopsSchema },
});

/** Recording a stop that is in force already records nothing. */
export const recordContactStop = defineRoute({
  ...onePerson,
  permission: 'party.records.manage',
  method: 'POST',
  idempotent: true,
  summary: 'Record that a person asked you to stop contacting them',
  body: contactStopInputSchema,
  responses: { 201: contactStopsSchema },
});

export const partyContactStopRoutes = { getContactStops, recordContactStop } as const;
