// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Meetings: a group's meeting with its agenda and minutes. A change sends
// the whole agenda, in order, and the server replaces it. Once the minutes
// are approved, the meeting, its agenda and its decisions change no more.
// Minutes and notes say who took part, so they are classified as personal
// (packages/db/classification) and never reach an audit event.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { choice, dateSchema, line, optionalLine, paragraphs, timestampSchema } from './schemas.ts';

export const MAX_AGENDA_ITEMS = 100;

export const meetingStatuses = ['planned', 'held', 'cancelled'] as const;

export type MeetingStatus = (typeof meetingStatuses)[number];

const agendaItemInputSchema = z.strictObject({
  title: line(200, governanceMessages.agendaTitle),
  notes: paragraphs(5000),
});

const agendaInputSchema = z
  .array(agendaItemInputSchema)
  .refine((items) => items.length <= MAX_AGENDA_ITEMS, says(governanceMessages.agenda));

const plan = {
  title: line(200, governanceMessages.meetingTitle),
  heldOn: dateSchema,
  location: optionalLine(200),
  agenda: agendaInputSchema,
};

/** Planning a meeting of a group. */
export const meetingInputSchema = z.strictObject({ boardId: idSchema, ...plan });

export type MeetingInput = z.infer<typeof meetingInputSchema>;

/** A meeting stays with its group. */
export const meetingUpdateSchema = z.strictObject({
  ...plan,
  status: choice(meetingStatuses, governanceMessages.status),
  minutes: paragraphs(50_000),
});

export type MeetingUpdate = z.infer<typeof meetingUpdateSchema>;

const summary = {
  id: idSchema,
  boardId: idSchema,
  title: z.string(),
  heldOn: dateSchema,
  location: z.string(),
  status: z.enum(meetingStatuses),
  minutesApprovedAt: timestampSchema.nullable(),
};

export const meetingSchema = z.object({
  ...summary,
  minutes: z.string(),
  agenda: z.array(z.object({ id: idSchema, title: z.string(), notes: z.string() })),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Meeting = z.infer<typeof meetingSchema>;

/** A group's meetings, latest first. */
export const meetingListSchema = z.object({
  meetings: z.array(
    z.object({ ...summary, decisionCount: z.int().min(0), commentCount: z.int().min(0) }),
  ),
});

export type MeetingList = z.infer<typeof meetingListSchema>;
