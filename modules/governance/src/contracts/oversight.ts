// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Seeing governance across every group (#188):
//
// - The decision register: every decision of every group, latest first,
//   searched by its title, outcome, group or the organisations it is about,
//   and narrowed by group, outcome and dates. A decision's wording stays on
//   its own page.
// - Attendance: who was at each meeting (present, sent apologies or absent),
//   and for each group, how often each person came to the meetings held in
//   the last year.
// - Terms of office: the open seats whose term ends within 90 days, or has
//   ended without the seat being closed, across every group.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { delegationRuleSchema } from './delegations.ts';
import { memberSchema } from './members.ts';
import { meetingStatuses } from './meetings.ts';
import { governanceMessages, says } from './messages.ts';
import { dateSchema, timestampSchema } from './schemas.ts';

/** The most decisions one read of the register returns. */
export const MAX_REGISTER = 500;

/** Days ahead that a term ending counts as coming up. */
export const TERM_WARNING_DAYS = 90;

/** The most people one meeting's attendance names. */
export const MAX_ATTENDANCE = 200;

const SEARCH_MAX = 100;

export const registerQuerySchema = z.strictObject({
  q: z
    .string()
    .trim()
    .refine((value) => value.length <= SEARCH_MAX, says(governanceMessages.searchTooLong))
    .optional(),
  boardId: idSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

export type RegisterQuery = z.infer<typeof registerQuerySchema>;

export const registerEntrySchema = z.object({
  id: idSchema,
  boardId: idSchema,
  boardName: z.string(),
  meetingId: idSchema.nullable(),
  title: z.string(),
  outcome: z.string(),
  decidedOn: dateSchema,
  votes: z.object({ for: z.int(), against: z.int(), abstained: z.int() }).nullable(),
  /** The organisations it is about; null where a record is gone. */
  subjects: z.array(z.object({ id: idSchema, name: z.string().nullable() })),
});

export type RegisterEntry = z.infer<typeof registerEntrySchema>;

export const decisionRegisterSchema = z.object({
  decisions: z.array(registerEntrySchema),
  /** More matched than MAX_REGISTER: narrow the search. */
  truncated: z.boolean(),
});

export type DecisionRegister = z.infer<typeof decisionRegisterSchema>;

export const attendanceStatuses = ['present', 'apologies', 'absent'] as const;

export type AttendanceStatus = (typeof attendanceStatuses)[number];

export const attendanceWords: Readonly<Record<AttendanceStatus, string>> = {
  present: 'Present',
  apologies: 'Sent apologies',
  absent: 'Absent',
};

/** Who was at a meeting. People left out have nothing recorded. */
export const attendanceInputSchema = z.strictObject({
  attendance: z
    .array(z.strictObject({ personId: idSchema, status: z.enum(attendanceStatuses) }))
    .max(MAX_ATTENDANCE)
    .refine(
      (rows) => new Set(rows.map(({ personId }) => personId)).size === rows.length,
      says(governanceMessages.attendanceTwice),
    ),
});

export type AttendanceInput = z.infer<typeof attendanceInputSchema>;

/**
 * A meeting's attendance: everyone whose seat was open on the meeting's date,
 * with their role, and anyone else recorded, with null for a role.
 */
export const meetingAttendanceSchema = z.object({
  people: z.array(
    z.object({
      personId: idSchema,
      /** Null for a person with no name on record, or whose record was erased. */
      personName: z.string().nullable(),
      role: z.string().nullable(),
      status: z.enum(attendanceStatuses).nullable(),
    }),
  ),
  /** When it was last recorded, or the meeting was made where nobody is, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type MeetingAttendance = z.infer<typeof meetingAttendanceSchema>;

/** How often each person came to the group's meetings held since `since`. */
export const boardAttendanceSchema = z.object({
  since: dateSchema,
  /** Meetings held since then. */
  held: z.int().min(0),
  people: z.array(
    z.object({
      personId: idSchema,
      present: z.int().min(0),
      apologies: z.int().min(0),
      absent: z.int().min(0),
    }),
  ),
});

export type BoardAttendance = z.infer<typeof boardAttendanceSchema>;

/** Open seats whose term ends soon or has ended, soonest first. */
export const termsEndingSchema = z.object({
  seats: z.array(
    memberSchema.extend({
      boardName: z.string(),
      termEndsOn: dateSchema,
      /** Negative once the term has ended. */
      daysLeft: z.int(),
    }),
  ),
});

export type TermsEnding = z.infer<typeof termsEndingSchema>;

/** How many meetings the overview lists in each part. */
export const OVERVIEW_MEETINGS = 5;

const overviewMeetingSchema = z.object({
  id: idSchema,
  boardId: idSchema,
  boardName: z.string(),
  title: z.string(),
  heldOn: dateSchema,
  status: z.enum(meetingStatuses),
  decisionCount: z.int().min(0),
});

/**
 * Governance at a glance (#243): the next meetings, the meetings whose
 * decisions and minutes still need finishing, this year's counts, and the
 * delegated authority about to lapse.
 */
export const governanceOverviewSchema = z.object({
  /** The funder's today, which every date here is counted from. */
  today: dateSchema,
  /** Planned meetings from today on, soonest first. */
  upcoming: z.array(overviewMeetingSchema),
  /** Meetings held, or due to have been, whose minutes are not approved, oldest first. */
  unfinished: z.array(overviewMeetingSchema),
  unfinishedCount: z.int().min(0),
  /** What groups are asked to decide between meetings and have no outcome yet, soonest to close first. */
  proposals: z.array(
    z.object({
      id: idSchema,
      title: z.string(),
      boardName: z.string(),
      closesOn: dateSchema,
      answered: z.int().min(0),
      asked: z.int().min(0),
    }),
  ),
  /** Meetings held, and decisions recorded at them, since 1 January. */
  meetingsThisYear: z.int().min(0),
  decisionsThisYear: z.int().min(0),
  /**
   * Delegated authority ending within DELEGATION_WARNING_DAYS, or ended and
   * not yet renewed or removed, soonest first.
   */
  delegationsEnding: z.array(delegationRuleSchema),
});

export type GovernanceOverview = z.infer<typeof governanceOverviewSchema>;
export type OverviewMeeting = GovernanceOverview['upcoming'][number];
