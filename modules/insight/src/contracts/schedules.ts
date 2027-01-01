// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Scheduled reports (issue 192): a member has a warehouse report emailed,
// weekly or monthly, at an hour in the funder's time zone, to themselves or
// to a team they are in. One schedule per member per report. The email
// names the report and links to it; it never carries a figure, which is
// worked out when someone opens the report (ADR 0032).

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { insightMessages, says } from './messages.ts';

export const scheduleFrequencies = ['weekly', 'monthly'] as const;

export type ScheduleFrequency = (typeof scheduleFrequencies)[number];

/** The member alone, or the members of one team they are in, as it is when each email goes. */
export const scheduleRecipients = ['me', 'team'] as const;

export type ScheduleRecipients = (typeof scheduleRecipients)[number];

/** Every month has a 28th, so a monthly schedule picks a day up to it. */
export const LAST_MONTH_DAY = 28;

export const reportScheduleInputSchema = z
  .strictObject({
    frequency: z.enum(scheduleFrequencies),
    /** A weekday, 1 for Monday to 7 for Sunday, or a day of the month from 1 to 28. */
    day: z.int().min(1).max(LAST_MONTH_DAY),
    hour: z.int().min(0).max(23),
    recipients: z.enum(scheduleRecipients),
    teamId: idSchema.nullable(),
    paused: z.boolean(),
  })
  .refine(({ frequency, day }) => frequency === 'monthly' || day <= 7, {
    ...says(insightMessages.scheduleDay),
    path: ['day'],
  })
  .refine(({ recipients, teamId }) => (recipients === 'team') === (teamId !== null), {
    ...says(insightMessages.scheduleTeam),
    path: ['teamId'],
  });

export type ReportScheduleInput = z.infer<typeof reportScheduleInputSchema>;

export const reportScheduleSchema = z.object({
  id: idSchema,
  reportId: idSchema,
  frequency: z.enum(scheduleFrequencies),
  day: z.int(),
  hour: z.int(),
  recipients: z.enum(scheduleRecipients),
  teamId: idSchema.nullable(),
  teamName: z.string().nullable(),
  paused: z.boolean(),
  /** When the next email goes; null while paused. */
  nextSendAt: z.iso.datetime().nullable(),
  lastSentAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});

export type ReportSchedule = z.infer<typeof reportScheduleSchema>;

/** The member's own schedule for a report, if any, and the time zone its hour is in. */
export const reportScheduleStateSchema = z.object({
  schedule: reportScheduleSchema.nullable(),
  timezone: z.string(),
});

export type ReportScheduleState = z.infer<typeof reportScheduleStateSchema>;
