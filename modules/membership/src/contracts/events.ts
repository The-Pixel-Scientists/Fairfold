// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Events for members. The event itself, and who came, are the shared record
// Communications keeps (migration 0285), so an event shows once wherever it
// is read. This adds what members need: when booking opens and closes, what
// a place costs each grade, and which member each place belongs to.

import { idSchema } from '@pixel-scientists/domain';
import { attendanceStatuses, eventKinds } from '@pixel-scientists/engage/contracts';
import { z } from 'zod';

import { memberLabelSchema, sources } from './members.ts';
import { membershipMessages, says } from './messages.ts';
import {
  amountMinorSchema,
  choice,
  countSchema,
  cursorSchema,
  daySchema,
  line,
  optionalLine,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { MAX_GRADES } from './settings.ts';

export const MAX_EVENT_PLACES = 5000;

/** What staff record of someone with a place once the day has passed. */
export const attendances = ['attended', 'spoke', 'did_not_attend'] as const;

export type Attendance = (typeof attendances)[number];

const clockTime = z
  .string()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, says(membershipMessages.time))
  .nullable();

const eventShape = {
  id: idSchema,
  title: z.string(),
  kind: z.string(),
  startsOn: daySchema,
  endsOn: daySchema.nullable(),
  startsTime: z.string().nullable(),
  endsTime: z.string().nullable(),
  place: z.string(),
  capacity: z.int().nullable(),
  /** Everyone with a place, those Communications added included. */
  taken: countSchema,
  /** Members with a place. */
  booked: countSchema,
  came: countSchema,
  open: z.boolean(),
  closesOn: daySchema.nullable(),
  cancelled: z.boolean(),
  /** Members with a place, on an event now over, with who came still to record. */
  toRecord: countSchema,
  priceMinor: countSchema,
};

export const memberEventSummarySchema = z.object(eventShape);

export type MemberEventSummary = z.infer<typeof memberEventSummarySchema>;

export const memberEventQuerySchema = z.strictObject({
  when: z.enum(['coming', 'past']).optional(),
  cursor: cursorSchema.optional(),
});

export type MemberEventQuery = z.infer<typeof memberEventQuerySchema>;

export const memberEventPageSchema = z.object({
  ...pageOf(memberEventSummarySchema).shape,
  currency: z.string(),
});

export type MemberEventPage = z.infer<typeof memberEventPageSchema>;

export const eventBookingSchema = z.object({
  id: idSchema,
  member: memberLabelSchema,
  /** Who is coming: the member, or someone from a member organisation. */
  personId: idSchema,
  person: z.string().nullable(),
  source: z.enum(sources),
  attendance: z.enum(attendanceStatuses).nullable(),
  chargeId: idSchema.nullable(),
  owedMinor: countSchema,
});

export type EventBooking = z.infer<typeof eventBookingSchema>;

const priceSchema = z.strictObject({ gradeId: idSchema, priceMinor: amountMinorSchema });

export const memberEventSchema = z.object({
  ...eventShape,
  currency: z.string(),
  description: z.string(),
  /** What someone with a place reads, such as how to join a call. */
  joiningWords: z.string(),
  prices: z.array(z.object({ ...priceSchema.shape, grade: z.string() })),
  bookings: z.array(eventBookingSchema),
  /** When it last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
  /** The same for who came, which is saved by itself. */
  attendanceUpdatedAt: timestampSchema,
});

export type MemberEvent = z.infer<typeof memberEventSchema>;

export const memberEventInputSchema = z
  .strictObject({
    title: line(200, membershipMessages.eventTitle),
    kind: choice(eventKinds, membershipMessages.eventKind),
    startsOn: z.iso.date(says(membershipMessages.eventStarts)),
    endsOn: z.iso.date(says(membershipMessages.eventEnds)).nullable(),
    startsTime: clockTime,
    endsTime: clockTime,
    place: optionalLine(200),
    description: paragraphs(5000),
    capacity: z
      .int(says(membershipMessages.capacity))
      .min(1, says(membershipMessages.capacity))
      .max(MAX_EVENT_PLACES, says(membershipMessages.capacity))
      .nullable(),
    open: z.boolean(),
    closesOn: z.iso.date(says(membershipMessages.closesOn)).nullable(),
    /** What a place costs, unless a grade has a price of its own. */
    priceMinor: amountMinorSchema.max(100_000_000, says(membershipMessages.money)),
    prices: z.array(priceSchema).max(MAX_GRADES),
    joiningWords: paragraphs(2000),
  })
  .refine((input) => input.endsOn === null || input.endsOn >= input.startsOn, {
    ...says(membershipMessages.eventEnds),
    path: ['endsOn'],
  })
  .refine((input) => input.endsTime === null || input.startsTime !== null, {
    ...says(membershipMessages.eventStartsTime),
    path: ['startsTime'],
  })
  // On one day an event ends after it starts (#729); over several, the last day says so.
  .refine(
    (input) =>
      input.startsTime === null ||
      input.endsTime === null ||
      (input.endsOn !== null && input.endsOn > input.startsOn) ||
      input.endsTime > input.startsTime,
    { ...says(membershipMessages.eventEndsTime), path: ['endsTime'] },
  )
  .refine(
    (input) => input.closesOn === null || input.closesOn <= (input.endsOn ?? input.startsOn),
    {
      ...says(membershipMessages.closesOn),
      path: ['closesOn'],
    },
  )
  .refine(
    (input) => new Set(input.prices.map((price) => price.gradeId)).size === input.prices.length,
    { ...says(membershipMessages.priceOnce), path: ['prices'] },
  );

export type MemberEventInput = z.infer<typeof memberEventInputSchema>;

export const bookPlaceSchema = z.strictObject({
  memberId: idSchema,
  /** Who is coming for a member organisation; null for a person who is the member. */
  personId: idSchema.nullable(),
});

export type BookPlace = z.infer<typeof bookPlaceSchema>;

export const recordAttendanceSchema = z.strictObject({
  bookingIds: z
    .array(idSchema)
    .min(1, says(membershipMessages.bookings))
    .max(MAX_EVENT_PLACES, says(membershipMessages.bookings)),
  attendance: choice(attendances, membershipMessages.attendance),
});

export type RecordAttendance = z.infer<typeof recordAttendanceSchema>;
