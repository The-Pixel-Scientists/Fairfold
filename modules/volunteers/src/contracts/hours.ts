// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Hours given, logged by the volunteer or for them, and confirmed by a
// member where the organisation asks for that.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import { personSchema } from './people.ts';
import {
  choice,
  countSchema,
  cursorSchema,
  daySchema,
  namedSchema,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

export const hoursStatuses = ['logged', 'confirmed', 'returned'] as const;

export type HoursStatus = (typeof hoursStatuses)[number];

export const hoursFields = {
  roleId: idSchema,
  workedOn: z.iso.date(says(volunteersMessages.workedOn)),
  minutes: z
    .int(says(volunteersMessages.minutes))
    .min(1, says(volunteersMessages.minutes))
    .max(1440, says(volunteersMessages.minutes)),
  note: paragraphs(500),
};

export const hoursInputSchema = z.strictObject({ volunteerId: idSchema, ...hoursFields });

export type HoursInput = z.infer<typeof hoursInputSchema>;

export const hoursQuerySchema = z.strictObject({
  status: z.enum(hoursStatuses).optional(),
  volunteer: idSchema.optional(),
  role: idSchema.optional(),
  from: daySchema.optional(),
  to: daySchema.optional(),
  /** Only those the caller can confirm. */
  mine: z.literal('yes').optional(),
  cursor: cursorSchema.optional(),
});

export type HoursQuery = z.infer<typeof hoursQuerySchema>;

export const hoursEntrySchema = z.object({
  id: idSchema,
  volunteerId: idSchema,
  person: personSchema,
  role: z.object({ id: idSchema, title: z.string() }),
  workedOn: daySchema,
  minutes: z.int(),
  note: z.string(),
  status: z.enum(hoursStatuses),
  returnNote: z.string(),
  /** Whether they came from a shift. */
  fromShift: z.boolean(),
  /** Until they are confirmed, the time already down from a shift that day, which these may count twice. */
  shiftMinutes: z.int().nullable(),
  /** Until they are confirmed, whether the day is before they started in the role. */
  beforeStart: z.boolean(),
  /** Who has to confirm them, where that is somebody other than the caller. */
  waitsFor: namedSchema.nullable(),
  updatedAt: timestampSchema,
});

export type HoursEntry = z.infer<typeof hoursEntrySchema>;

export const hoursPageSchema = z.object({
  /** The time every entry in the answer's filters adds up to, not only this page's. */
  minutes: countSchema,
  /** Whether whoever looks after a role confirms its hours. */
  leadConfirms: z.boolean(),
  ...pageOf(hoursEntrySchema).shape,
});

export type HoursPage = z.infer<typeof hoursPageSchema>;

export const settleHoursSchema = z
  .strictObject({
    ids: z.array(idSchema).min(1, says(volunteersMessages.hoursToConfirm)).max(200),
    outcome: choice(['confirm', 'return'], volunteersMessages.hoursToConfirm),
    /** What needs changing, when they are sent back. The volunteer reads it. */
    note: paragraphs(500),
  })
  .refine((input) => input.outcome === 'confirm' || input.note !== '', {
    ...says(volunteersMessages.returnNote),
    path: ['note'],
  });

export type SettleHours = z.infer<typeof settleHoursSchema>;

export const settledHoursSchema = z.object({ settled: countSchema });
