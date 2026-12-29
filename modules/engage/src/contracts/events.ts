// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Events: convenings, workshops, briefings and other gatherings the funder
// runs or takes part in, and each person's part in them. An event may
// belong to a programme and may take sign-ups through a Forms registration
// form. Who came shows on the person's and the organisation's records.
// Kinds of event are keys whose words each funder sets (wording keys
// event_kind.*), as are the attendance words (attendance.*).

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { engageMessages, says } from './messages.ts';
import { choice, countSchema, line, optionalLine, paragraphs, timestampSchema } from './schemas.ts';

/** The most people one event records. */
export const MAX_EVENT_PEOPLE = 5_000;

/** The limit of an event's description. */
export const MAX_EVENT_DESCRIPTION = 5_000;

/** The kinds of event Fairfold ships; each funder words them its own way. */
export const eventKinds = [
  'convening',
  'workshop',
  'briefing',
  'webinar',
  'visit',
  'other',
] as const;

export type EventKind = (typeof eventKinds)[number];

/** A person's part in an event, from first asked to the day itself. */
export const attendanceStatuses = [
  'invited',
  'registered',
  'attended',
  'spoke',
  'did_not_attend',
] as const;

export type AttendanceStatus = (typeof attendanceStatuses)[number];

/** Statuses that mean the person was there. */
export const cameStatuses: readonly AttendanceStatus[] = ['attended', 'spoke'];

/** Where an attendance row came from. */
export const attendanceSources = ['staff', 'registration_form'] as const;

export type AttendanceSource = (typeof attendanceSources)[number];

const dateSchema = z.iso.date();

export const eventInputSchema = z
  .strictObject({
    title: line(200, engageMessages.eventTitle),
    kind: choice(eventKinds, engageMessages.eventKind),
    startsOn: z.iso.date(says(engageMessages.startsOn)),
    /** Null for an event on one day. */
    endsOn: z.iso.date(says(engageMessages.endsOn)).nullable(),
    place: optionalLine(200),
    description: paragraphs(MAX_EVENT_DESCRIPTION),
    /** The number of places, or null when there is no limit. */
    capacity: z
      .int(says(engageMessages.capacity))
      .min(1, says(engageMessages.capacity))
      .max(1_000_000, says(engageMessages.capacity))
      .nullable(),
    programmeId: idSchema.nullable(),
    registrationFormId: idSchema.nullable(),
  })
  .refine((input) => input.endsOn === null || input.endsOn >= input.startsOn, {
    ...says(engageMessages.endsOn),
    path: ['endsOn'],
  });

export type EventInput = z.infer<typeof eventInputSchema>;

export const attendeeInputSchema = z.strictObject({
  /** The person in the shared record. */
  personId: idSchema,
  /** The organisation they came for, if any. */
  organisationId: idSchema.nullable(),
  status: choice(attendanceStatuses, engageMessages.attendance),
});

export type AttendeeInput = z.infer<typeof attendeeInputSchema>;

export const attendeeChangeSchema = z.strictObject({
  organisationId: idSchema.nullable(),
  status: choice(attendanceStatuses, engageMessages.attendance),
});

export type AttendeeChange = z.infer<typeof attendeeChangeSchema>;

/** How many people are at each status, and in all. */
export const attendanceCountsSchema = z.object({
  invited: countSchema,
  registered: countSchema,
  attended: countSchema,
  spoke: countSchema,
  didNotAttend: countSchema,
  total: countSchema,
});

export type AttendanceCounts = z.infer<typeof attendanceCountsSchema>;

const namedSchema = z.object({ id: idSchema, title: z.string() });

const eventShape = {
  id: idSchema,
  title: z.string(),
  kind: z.string(),
  startsOn: dateSchema,
  endsOn: dateSchema.nullable(),
  place: z.string(),
  capacity: z.int().nullable(),
  /** Null when the event belongs to no programme, or the programme is out of reach. */
  programme: namedSchema.nullable(),
  cancelledAt: timestampSchema.nullable(),
  counts: attendanceCountsSchema,
  updatedAt: timestampSchema,
};

export const eventSummarySchema = z.object(eventShape);

export type EventSummary = z.infer<typeof eventSummarySchema>;

export const attendeeSchema = z.object({
  id: idSchema,
  personId: idSchema,
  /** Null when the record has no name to show. */
  personName: z.string().nullable(),
  /** False once the person is erased or merged away. */
  current: z.boolean(),
  organisationId: idSchema.nullable(),
  organisationName: z.string().nullable(),
  status: z.enum(attendanceStatuses),
  source: z.enum(attendanceSources),
  updatedAt: timestampSchema,
});

export type Attendee = z.infer<typeof attendeeSchema>;

export const eventSchema = z.object({
  ...eventShape,
  description: z.string(),
  programmeId: idSchema.nullable(),
  registrationFormId: idSchema.nullable(),
  registrationForm: namedSchema.nullable(),
  createdAt: timestampSchema,
  attendees: z.array(attendeeSchema),
});

export type Event = z.infer<typeof eventSchema>;

/** The figures over a funder's events, for the top of the list. */
export const eventFiguresSchema = z.object({
  /** Events not cancelled that start today or later. */
  upcoming: countSchema,
  /** Events not cancelled that started in the last twelve months. */
  heldLastYear: countSchema,
  /** Attendance at those events: people who came, counting a person at two events twice. */
  attendedLastYear: countSchema,
  /** Different people who came to any of them. */
  peopleLastYear: countSchema,
  /** Of the people registered for those events, how many came, in whole per cent; null with none registered. */
  turnoutPercent: z.int().min(0).max(100).nullable(),
});

export type EventFigures = z.infer<typeof eventFiguresSchema>;

/** Newest first by start. */
export const eventListSchema = z.object({
  figures: eventFiguresSchema,
  events: z.array(eventSummarySchema),
  /** True where there are more than the list holds: the newest are listed. */
  truncated: z.boolean().optional(),
});

export type EventList = z.infer<typeof eventListSchema>;

/** What an event can link to: the funder's programmes and its registration forms. */
export const eventChoicesSchema = z.object({
  programmes: z.array(namedSchema),
  registrationForms: z.array(namedSchema),
});

export type EventChoices = z.infer<typeof eventChoicesSchema>;

/** One person's or one organisation's events. */
export const attendanceQuerySchema = z
  .strictObject({ person: idSchema.optional(), organisation: idSchema.optional() })
  .refine((query) => (query.person === undefined) !== (query.organisation === undefined), {
    ...says(engageMessages.attendanceFor),
    path: ['person'],
  });

export type AttendanceQuery = z.infer<typeof attendanceQuerySchema>;

export const attendanceEntrySchema = z.object({
  attendeeId: idSchema,
  eventId: idSchema,
  title: z.string(),
  kind: z.string(),
  startsOn: dateSchema,
  cancelled: z.boolean(),
  status: z.enum(attendanceStatuses),
  personId: idSchema,
  personName: z.string().nullable(),
  organisationName: z.string().nullable(),
});

export type AttendanceEntry = z.infer<typeof attendanceEntrySchema>;

/** Newest event first, with how many events and how many the party came to. */
export const attendanceListSchema = z.object({
  events: countSchema,
  came: countSchema,
  spoke: countSchema,
  entries: z.array(attendanceEntrySchema),
  /** True where there are more than `entries` holds; the three counts above still cover every one. */
  truncated: z.boolean().optional(),
});

export type AttendanceList = z.infer<typeof attendanceListSchema>;

/** What taking in sign-ups from the registration form did. */
export const registrationsTakenSchema = z.object({
  event: eventSchema,
  /** People added as registered. */
  added: countSchema,
  /** People already recorded against the event, left as they were. */
  already: countSchema,
  /** Responses made without signing in, which name no one; staff add those people by hand. */
  anonymous: countSchema,
});

export type RegistrationsTaken = z.infer<typeof registrationsTakenSchema>;
