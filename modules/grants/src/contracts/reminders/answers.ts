// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the reminder routes answer: staff answers only. A reminder's history
// says what was due and what happened to it, never anything about the
// application, assignment or decision it concerns (rule 9).

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { reminderEmailSchema } from './emails.ts';
import { reminderKindSchema, reminderOutcomeSchema, reminderReasonSchema } from './lists.ts';

/** The chosen template, or null, and its words: the kind's defaults while none is chosen. */
const chosenEmail = { templateId: idSchema.nullable(), email: reminderEmailSchema };

/** A round's reminder setting as saved; `version` counts its configuration versions from 1. */
export const reminderSettingSchema = z.object({
  draft: z.object({ enabled: z.boolean(), daysBefore: z.array(z.int()), ...chosenEmail }),
  review: z.object({
    enabled: z.boolean(),
    overdueAfterDays: z.int(),
    repeatEveryDays: z.int(),
    ...chosenEmail,
  }),
  opening: z.object({ enabled: z.boolean(), ...chosenEmail }),
  report: z.object({ enabled: z.boolean(), repeatEveryDays: z.int(), ...chosenEmail }),
  escalation: z.object({ enabled: z.boolean(), ...chosenEmail }),
  version: z.int(),
  updatedAt: z.iso.datetime(),
});

export type ReminderSetting = z.infer<typeof reminderSettingSchema>;

/**
 * A round's setting, or null until someone saves one: then no reminders are
 * sent. `defaults` are the words each kind starts from.
 */
export const reminderSettingAnswerSchema = z.object({
  setting: reminderSettingSchema.nullable(),
  defaults: z.record(reminderKindSchema, reminderEmailSchema),
});

export type ReminderSettingAnswer = z.infer<typeof reminderSettingAnswerSchema>;

/**
 * A reminder that was due, when it was dealt with and what happened.
 * `reason` is set when it was not sent or could not be.
 */
export const reminderEntrySchema = z.object({
  kind: reminderKindSchema,
  at: z.iso.datetime(),
  outcome: reminderOutcomeSchema,
  reason: reminderReasonSchema.nullable(),
});

/** The reminders for one submission or assignment, the latest first. */
export const reminderHistorySchema = z.object({ reminders: z.array(reminderEntrySchema) });

export type ReminderHistory = z.infer<typeof reminderHistorySchema>;
