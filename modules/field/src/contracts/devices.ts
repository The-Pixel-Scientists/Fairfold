// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The phones members use, and what an organisation lets them do (ADR 0080).

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fieldMessages } from './messages.ts';
import { cursorSchema, line, timestampSchema, unique, whole } from './schemas.ts';
import { kindSchema, memberSchema, workItemSchema } from './work.ts';

/** The rules a phone keeps by itself, sent to it each time it reaches the server. */
export const phoneRulesSchema = z.strictObject({
  holdDays: z.int().min(1).max(14),
  lockMinutes: z.int().min(1).max(30),
  passcodeTries: z.int().min(5).max(10),
  photos: z.boolean(),
});

export type PhoneRules = z.infer<typeof phoneRulesSchema>;

export const defaultPhoneRules: PhoneRules = {
  holdDays: 7,
  lockMinutes: 10,
  passcodeTries: 10,
  photos: true,
};

export const fieldSettingsSchema = phoneRulesSchema.extend({
  /** Every kind of record a tool offers, and whether this organisation lets it go on a phone. */
  kinds: z.array(
    z.strictObject({
      kind: kindSchema,
      label: z.string(),
      tool: z.string(),
      on: z.boolean(),
    }),
  ),
  updatedAt: timestampSchema.nullable(),
});

export type FieldSettings = z.infer<typeof fieldSettingsSchema>;

export const fieldSettingsInputSchema = z.strictObject({
  holdDays: whole(1, 14, fieldMessages.holdDays),
  lockMinutes: whole(1, 30, fieldMessages.lockMinutes),
  passcodeTries: whole(5, 10, fieldMessages.passcodeTries),
  photos: z.boolean(),
  kindsOff: z
    .array(kindSchema)
    .max(50)
    .refine(...unique((kind: string) => kind)),
});

export type FieldSettingsInput = z.infer<typeof fieldSettingsInputSchema>;

export const deviceInputSchema = z.strictObject({ name: line(80, fieldMessages.deviceName) });

export type DeviceInput = z.infer<typeof deviceInputSchema>;

/** What a phone is told when it is set up, and each time it reaches the server. */
export const phoneStateSchema = z.strictObject({
  deviceId: idSchema,
  name: z.string(),
  /** The phone must wipe itself. */
  stopped: z.boolean(),
  rules: phoneRulesSchema,
});

export type PhoneState = z.infer<typeof phoneStateSchema>;

/** All a phone is told when its member is not signed in on it. */
export const phoneStoppedSchema = z.strictObject({ stopped: z.boolean() });

export type PhoneStopped = z.infer<typeof phoneStoppedSchema>;

export const deviceSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  member: memberSchema,
  /** Records taken out on it that have neither come back nor run out. */
  recordsOut: z.int().min(0),
  setUpAt: timestampSchema,
  lastSeenAt: timestampSchema,
  stoppedAt: timestampSchema.nullable(),
  stoppedBy: memberSchema.nullable(),
});

export type Device = z.infer<typeof deviceSchema>;

export const deviceListSchema = z.strictObject({ devices: z.array(deviceSchema) });

export const devicePageSchema = deviceListSchema.extend({ nextCursor: cursorSchema.nullable() });

export const deviceQuerySchema = z.strictObject({
  state: z.enum(['in_use', 'stopped']).optional(),
  cursor: cursorSchema.optional(),
});

export type DeviceQuery = z.infer<typeof deviceQuerySchema>;

/** The Field App's first page: what is coming up, what waits for a person, and the last 12 months. */
export const fieldOverviewSchema = z.strictObject({
  upcoming: z.array(workItemSchema),
  upcomingCount: z.int().min(0),
  /** Sends with a clash the member may settle. */
  waitingCount: z.int().min(0),
  /** The member's own phones in use, and the records out on them. */
  phoneCount: z.int().min(0),
  recordsOut: z.int().min(0),
  /** Whose sends the figures count. */
  whose: z.enum(['mine', 'everyone']),
  months: z.array(
    z.strictObject({
      /** `YYYY-MM`. */
      month: z.string().regex(/^\d{4}-\d{2}$/),
      sent: z.int().min(0),
      clashed: z.int().min(0),
      photos: z.int().min(0),
    }),
  ),
  /** The middle time from finishing on the phone to reaching the record, in minutes; null with none sent. */
  middleMinutes: z.int().min(0).nullable(),
});

export type FieldOverview = z.infer<typeof fieldOverviewSchema>;
