// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shifts: the times a role needs people, how many, who has a place and who
// came. Two shifts that overlap are pointed out before anyone takes a
// place, and the person decides.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import { personSchema } from './people.ts';
import {
  choice,
  countSchema,
  daySchema,
  optionalLine,
  pageOf,
  paragraphs,
  cursorSchema,
  timestampSchema,
} from './schemas.ts';

const MAX_SHIFT_MS = 72 * 60 * 60 * 1000;

const shiftFields = {
  startsAt: z.iso.datetime(says(volunteersMessages.startsAt)),
  endsAt: z.iso.datetime(says(volunteersMessages.endsAt)),
  place: optionalLine(200),
  note: paragraphs(1000),
  places: z
    .int(says(volunteersMessages.shiftPlaces))
    .min(1, says(volunteersMessages.shiftPlaces))
    .max(1000, says(volunteersMessages.shiftPlaces)),
  /** Whether volunteers active in the role may take a place on the portal. */
  selfBooking: z.boolean(),
};

const inOrder = ({ startsAt, endsAt }: { startsAt: string; endsAt: string }): boolean => {
  const length = Date.parse(endsAt) - Date.parse(startsAt);
  return length > 0 && length <= MAX_SHIFT_MS;
};
const order = { ...says(volunteersMessages.endsAt), path: ['endsAt'] };

export const shiftInputSchema = z
  .strictObject({
    roleId: idSchema,
    ...shiftFields,
    /** How many weeks in all, on the same day at the same local time. 1 makes one shift. */
    weeks: z
      .int(says(volunteersMessages.repeats))
      .min(1, says(volunteersMessages.repeats))
      .max(52, says(volunteersMessages.repeats)),
  })
  .refine(inOrder, order);

export type ShiftInput = z.infer<typeof shiftInputSchema>;

export const shiftChangeSchema = z.strictObject(shiftFields).refine(inOrder, order);

export type ShiftChange = z.infer<typeof shiftChangeSchema>;

export const shiftStatuses = ['planned', 'cancelled'] as const;

export const shiftQuerySchema = z
  .strictObject({
    from: daySchema,
    to: daySchema,
    role: idSchema.optional(),
    /** Only shifts with places still to fill. */
    unfilled: z.literal('yes').optional(),
    /** Only shifts that have ended with someone's attendance still to record. */
    unrecorded: z.literal('yes').optional(),
    cursor: cursorSchema.optional(),
  })
  .refine(({ from, to }) => to >= from, { ...says(volunteersMessages.range), path: ['to'] });

export type ShiftQuery = z.infer<typeof shiftQuerySchema>;

const shiftShape = {
  id: idSchema,
  role: z.object({ id: idSchema, title: z.string() }),
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  place: z.string(),
  places: z.int(),
  /** Places taken: booked, came and did not come. */
  taken: countSchema,
  selfBooking: z.boolean(),
  status: z.enum(shiftStatuses),
};

export const shiftSummarySchema = z.object({
  ...shiftShape,
  /** Who has a place, in the order they took it. */
  people: z.array(z.object({ volunteerId: idSchema, name: z.string().nullable() })),
});

export type ShiftSummary = z.infer<typeof shiftSummarySchema>;

export const shiftPageSchema = pageOf(shiftSummarySchema);

export type ShiftPage = z.infer<typeof shiftPageSchema>;

export const bookingStatuses = ['booked', 'cancelled', 'attended', 'missed'] as const;

export type BookingStatus = (typeof bookingStatuses)[number];

export const bookingSchema = z.object({
  id: idSchema,
  volunteerId: idSchema,
  person: personSchema,
  status: z.enum(bookingStatuses),
  source: z.enum(['portal', 'staff']),
  /** The hours recorded from this shift, in minutes. */
  minutes: countSchema.nullable(),
  /** Whether another place of theirs overlaps this shift. */
  clash: z.boolean(),
});

export type Booking = z.infer<typeof bookingSchema>;

export const shiftSchema = z.object({
  ...shiftShape,
  note: z.string(),
  seriesId: idSchema.nullable(),
  /** The other shifts made with it that are still to come. */
  seriesToCome: countSchema,
  bookings: z.array(bookingSchema),
  /** Active volunteers in the role with no place on it yet. */
  available: z.array(
    z.object({ volunteerId: idSchema, name: z.string().nullable(), clash: z.boolean() }),
  ),
  updatedAt: timestampSchema,
  /** When anybody's place, or the hours they gave, last changed. */
  attendanceUpdatedAt: timestampSchema,
});

export type Shift = z.infer<typeof shiftSchema>;

/** The first shift made, under its own id, and how many there are with it. */
export const shiftsMadeSchema = z.object({ id: idSchema, made: countSchema, first: shiftSchema });

export const cancelShiftSchema = z.strictObject({
  /** Cancel every shift to come that was made with it, too. */
  series: z.boolean(),
});

export const bookingInputSchema = z.strictObject({ volunteerId: idSchema, goAhead: z.boolean() });

export type BookingInput = z.infer<typeof bookingInputSchema>;

export const attendanceInputSchema = z.strictObject({
  people: z
    .array(
      z.strictObject({
        bookingId: idSchema,
        status: choice(
          ['booked', 'attended', 'missed', 'cancelled'],
          volunteersMessages.bookingStatus,
        ),
        /** The time they gave, for someone who came. */
        minutes: z
          .int(says(volunteersMessages.minutes))
          .min(1, says(volunteersMessages.minutes))
          .max(1440, says(volunteersMessages.minutes))
          .nullable(),
      }),
    )
    .min(1)
    .max(1000),
});

export type AttendanceInput = z.infer<typeof attendanceInputSchema>;
