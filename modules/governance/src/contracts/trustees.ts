// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Trustees' own pages in the portal, and a person's own declarations (#394,
// ADR 0069). Staff let a person who holds a seat in: an invitation goes to
// one address, and the account that takes it up is tied to that person.
// From then on a trustee sees the groups they hold an open seat on, and
// nothing of any other. Minutes are shown once approved.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { trusteeCommentSchema } from './comments.ts';
import { decisionSchema } from './decisions.ts';
import { interestSchema } from './interests.ts';
import { meetingStatuses } from './meetings.ts';
import { attendanceStatuses } from './oversight.ts';
import { governanceMessages, says } from './messages.ts';
import {
  dateSchema,
  line,
  namedSchema,
  pagedFields,
  pageSchema,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

export const TRUSTEE_PAGE_SIZE = 25;

export const trusteeAccessStatuses = ['none', 'invited', 'expired', 'active'] as const;
export type TrusteeAccessStatus = (typeof trusteeAccessStatuses)[number];

export const trusteeInviteSchema = z.strictObject({
  personId: idSchema,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(320)
    .pipe(z.email({ ...says(governanceMessages.email) })),
});
export type TrusteeInvite = z.infer<typeof trusteeInviteSchema>;

/** Everyone who holds an open seat, with where their access and declarations stand. */
export const trusteeAccessListSchema = z.object({
  today: dateSchema,
  people: z.array(
    z.object({
      personId: idSchema,
      name: z.string().nullable(),
      boards: z.array(namedSchema),
      /** Null until they are first invited. */
      accessId: idSchema.nullable(),
      status: z.enum(trusteeAccessStatuses),
      /** Where the waiting invitation went, or the address on their record. */
      email: z.string().nullable(),
      expiresAt: timestampSchema.nullable(),
      since: timestampSchema.nullable(),
      interests: z.int().min(0),
      confirmedOn: dateSchema.nullable(),
      /** They have never confirmed their declarations, or not within the usual time. */
      confirmationDue: z.boolean(),
    }),
  ),
});
export type TrusteeAccessList = z.infer<typeof trusteeAccessListSchema>;

export const joinBoardSchema = z.strictObject({ token: z.string().min(20).max(200) });
export type JoinBoard = z.infer<typeof joinBoardSchema>;

/**
 * What a person declares about themselves. They name an organisation in
 * their own words; whoever keeps the register then links it to the record.
 */
export const ownInterestInputSchema = z.strictObject({
  nature: line(100, governanceMessages.nature),
  summary: paragraphs(2000).refine(
    (value) => value !== '',
    says(governanceMessages.interestSummary),
  ),
});
export type OwnInterestInput = z.infer<typeof ownInterestInputSchema>;

export const ownInterestsSchema = z.object({
  today: dateSchema,
  interests: z.array(
    interestSchema.pick({
      id: true,
      nature: true,
      summary: true,
      declaredOn: true,
      endedOn: true,
      organisationName: true,
    }),
  ),
  /** When they last said that this is right, and when to say so again. */
  confirmedOn: dateSchema.nullable(),
  dueOn: dateSchema.nullable(),
});
export type OwnInterests = z.infer<typeof ownInterestsSchema>;

export const trusteeMeetingRowSchema = z.object({
  id: idSchema,
  board: namedSchema,
  title: z.string(),
  heldOn: dateSchema,
  location: z.string(),
  status: z.enum(meetingStatuses),
  minutesApproved: z.boolean(),
  decisions: z.int().min(0),
  /** Whether the trustee was there, where that was recorded. */
  attendance: z.enum(attendanceStatuses).nullable(),
});
export type TrusteeMeetingRow = z.infer<typeof trusteeMeetingRowSchema>;

export const trusteeHomeSchema = z.object({
  today: dateSchema,
  boards: z.array(
    namedSchema.extend({
      kind: z.string(),
      description: z.string(),
      role: z.string(),
      startedOn: dateSchema.nullable(),
      termEndsOn: dateSchema.nullable(),
      members: z.array(z.object({ name: z.string().nullable(), role: z.string() })),
    }),
  ),
  /** Planned meetings from today, soonest first. */
  upcoming: z.array(trusteeMeetingRowSchema),
  /** What their groups have been asked to decide and they have not answered, soonest first. */
  proposals: z.array(
    z.object({ id: idSchema, title: z.string(), board: namedSchema, closesOn: dateSchema }),
  ),
  policiesToRead: z.int().min(0),
  interests: z.int().min(0),
  confirmedOn: dateSchema.nullable(),
  confirmationDue: z.boolean(),
  /** Meetings held in the last year in the trustee's groups, and those they came to. */
  held: z.int().min(0),
  present: z.int().min(0),
});
export type TrusteeHome = z.infer<typeof trusteeHomeSchema>;

export const trusteeMeetingsQuerySchema = z.strictObject({
  board: idSchema.optional(),
  when: z.enum(['past', 'planned']).optional(),
  page: pageSchema,
});
export type TrusteeMeetingsQuery = z.infer<typeof trusteeMeetingsQuerySchema>;

export const trusteeMeetingsSchema = z.object({
  meetings: z.array(trusteeMeetingRowSchema),
  ...pagedFields,
  boards: z.array(namedSchema),
});
export type TrusteeMeetings = z.infer<typeof trusteeMeetingsSchema>;

/** A decision without how each person voted: the pack and the minutes hold that. */
export const trusteeDecisionSchema = decisionSchema
  .pick({
    id: true,
    title: true,
    text: true,
    outcome: true,
    decidedOn: true,
    votes: true,
  })
  .extend({ board: namedSchema, meetingId: idSchema.nullable() });
export type TrusteeDecision = z.infer<typeof trusteeDecisionSchema>;

export const trusteeMeetingSchema = trusteeMeetingRowSchema.extend({
  agenda: z.array(z.object({ title: z.string(), notes: z.string() })),
  /** Null until they are approved. */
  minutes: z.string().nullable(),
  recorded: z.array(trusteeDecisionSchema),
  /** What the group and staff said about its papers, oldest first. */
  comments: z.array(trusteeCommentSchema),
  /** False once it is cancelled or its minutes are approved. */
  takesComments: z.boolean(),
});
export type TrusteeMeeting = z.infer<typeof trusteeMeetingSchema>;

export const trusteeDecisionsQuerySchema = z.strictObject({
  search: z.string().trim().max(100, says(governanceMessages.searchTooLong)).optional(),
  board: idSchema.optional(),
  page: pageSchema,
});
export type TrusteeDecisionsQuery = z.infer<typeof trusteeDecisionsQuerySchema>;

export const trusteeDecisionsSchema = z.object({
  decisions: z.array(trusteeDecisionSchema),
  ...pagedFields,
  boards: z.array(namedSchema),
});
export type TrusteeDecisions = z.infer<typeof trusteeDecisionsSchema>;
