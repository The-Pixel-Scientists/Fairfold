// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People who volunteer: where each stands in each role, what they have been
// asked for and what has been seen, how they were thanked, and when they
// left. A person's name and address are the shared record's, read when shown.
//
// A check on a person is recorded as seen: its level, the day and who saw
// it. What a certificate or a reference says is never asked for or stored
// (ADR 0041, ADR 0076), and the screens say so beside the box. Nothing here
// scores, ranks or turns anyone away: a member moves people between stages.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import {
  choice,
  countSchema,
  cursorSchema,
  daySchema,
  optionalLine,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { requirementKinds, stageKinds } from './settings.ts';

export const MAX_NOTE = 2000;

/** Which volunteers a list shows: by what they are doing now, or gone. */
export const volunteerStates = ['active', 'applying', 'paused', 'none', 'left'] as const;

export type VolunteerState = (typeof volunteerStates)[number];

export const volunteerQuerySchema = z.strictObject({
  search: z.string().trim().max(200).optional(),
  state: z.enum(volunteerStates).optional(),
  role: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type VolunteerQuery = z.infer<typeof volunteerQuerySchema>;

const stageOf = z.object({ id: idSchema, name: z.string(), kind: z.enum(stageKinds) });

export const personSchema = z.object({
  /** Null once their record has been cleared, when their time was up. */
  personId: idSchema.nullable(),
  /** Null when the record has no name to show. */
  name: z.string().nullable(),
  /** False once the person is erased, merged away or cleared. */
  current: z.boolean(),
});

export type Person = z.infer<typeof personSchema>;

export const volunteerSummarySchema = z.object({
  id: idSchema,
  person: personSchema,
  sinceOn: daySchema,
  leftOn: daySchema.nullable(),
  /** The roles they are in now, with where each stands. */
  roles: z.array(z.object({ id: idSchema, title: z.string(), stage: stageOf })),
  /** Confirmed hours in the last twelve months, in minutes. */
  minutesLastYear: countSchema,
  /** How many things their roles ask for that are missing or have lapsed. */
  missing: countSchema,
});

export type VolunteerSummary = z.infer<typeof volunteerSummarySchema>;

export const volunteerPageSchema = pageOf(volunteerSummarySchema);

export type VolunteerPage = z.infer<typeof volunteerPageSchema>;

/** Each involvement at the stages where people are applying, for the board and its lists. */
export const applicationQuerySchema = z.strictObject({
  role: idSchema.optional(),
  stage: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type ApplicationQuery = z.infer<typeof applicationQuerySchema>;

export const applicationSummarySchema = z.object({
  id: idSchema,
  volunteerId: idSchema,
  person: personSchema,
  role: z.object({ id: idSchema, title: z.string() }),
  stage: stageOf,
  source: z.enum(['portal', 'staff']),
  appliedAt: timestampSchema,
  /** When they reached this stage. */
  stageSince: timestampSchema,
  missing: countSchema,
});

export type ApplicationSummary = z.infer<typeof applicationSummarySchema>;

export const applicationPageSchema = z.object({
  /** How many are at each stage where people are applying, under the role chosen. */
  stages: z.array(stageOf.extend({ people: countSchema })),
  ...pageOf(applicationSummarySchema).shape,
});

export type ApplicationPage = z.infer<typeof applicationPageSchema>;

export const evidenceStatuses = ['asked', 'seen', 'not_accepted'] as const;

export type EvidenceStatus = (typeof evidenceStatuses)[number];

export const evidenceInputSchema = z
  .strictObject({
    requirementId: idSchema,
    status: choice(evidenceStatuses, volunteersMessages.evidenceStatus),
    /** One of the requirement's levels, or empty. */
    level: optionalLine(60),
    /** Which one it is, such as "Former manager". Never a certificate number or what it says. */
    detail: optionalLine(200),
    seenOn: z.iso.date(says(volunteersMessages.seenOn)).nullable(),
    /** Null works the day out from how long the requirement stays good for. */
    expiresOn: z.iso.date(says(volunteersMessages.expiresOn)).nullable(),
  })
  .refine((input) => (input.status === 'asked') === (input.seenOn === null), {
    ...says(volunteersMessages.seenOn),
    path: ['seenOn'],
  })
  .refine(
    (input) =>
      input.expiresOn === null ||
      (input.status === 'seen' && input.seenOn !== null && input.expiresOn > input.seenOn),
    { ...says(volunteersMessages.expiresOn), path: ['expiresOn'] },
  );

export type EvidenceInput = z.infer<typeof evidenceInputSchema>;

/** Whether a piece of evidence counts today. */
export const evidenceStates = ['asked', 'good', 'soon', 'lapsed', 'not_accepted'] as const;

export type EvidenceState = (typeof evidenceStates)[number];

export const evidenceSchema = z.object({
  id: idSchema,
  requirement: z.object({ id: idSchema, name: z.string(), kind: z.enum(requirementKinds) }),
  status: z.enum(evidenceStatuses),
  state: z.enum(evidenceStates),
  level: z.string(),
  detail: z.string(),
  seenOn: daySchema.nullable(),
  /** The member who saw it. */
  seenBy: z.string().nullable(),
  expiresOn: daySchema.nullable(),
  /** Whether a later one for the same thing has taken its place. */
  replaced: z.boolean(),
  updatedAt: timestampSchema,
});

export type Evidence = z.infer<typeof evidenceSchema>;

/** What a role asks for and what this person has shown. */
export const readinessSchema = z.object({
  requirementId: idSchema,
  name: z.string(),
  kind: z.enum(requirementKinds),
  needed: z.int(),
  good: z.int(),
  /** Whether enough of it is good today. */
  met: z.boolean(),
  /** The earliest day one that counts lapses, if any does. */
  lapsesOn: daySchema.nullable(),
});

export type Readiness = z.infer<typeof readinessSchema>;

export const involvementSchema = z.object({
  id: idSchema,
  role: z.object({ id: idSchema, title: z.string() }),
  stage: stageOf,
  source: z.enum(['portal', 'staff']),
  message: z.string(),
  /** The answers they sent with their application, while Forms keeps them. */
  responseId: idSchema.nullable(),
  formId: idSchema.nullable(),
  startedOn: daySchema.nullable(),
  endedOn: daySchema.nullable(),
  createdAt: timestampSchema,
  readiness: z.array(readinessSchema),
  moves: z.array(
    z.object({
      id: idSchema,
      from: z.string().nullable(),
      to: z.string(),
      /** How much of what the role asks for was missing when they moved. */
      missing: countSchema,
      note: z.string(),
      at: timestampSchema,
      by: z.string().nullable(),
    }),
  ),
});

export type Involvement = z.infer<typeof involvementSchema>;

export const thanksInputSchema = z.strictObject({
  kindId: idSchema,
  givenOn: z.iso.date(says(volunteersMessages.givenOn)),
  message: paragraphs(1000),
  /** Whether they see it on the portal. */
  shown: z.boolean(),
});

export type ThanksInput = z.infer<typeof thanksInputSchema>;

export const thanksSchema = z.object({
  id: idSchema,
  kind: z.string(),
  givenOn: daySchema,
  message: z.string(),
  shown: z.boolean(),
  by: z.string().nullable(),
});

export type Thanks = z.infer<typeof thanksSchema>;

export const volunteerSchema = z.object({
  id: idSchema,
  person: personSchema,
  sinceOn: daySchema,
  leftOn: daySchema.nullable(),
  leavingReason: z.string().nullable(),
  note: z.string(),
  involvements: z.array(involvementSchema),
  evidence: z.array(evidenceSchema),
  thanks: z.array(thanksSchema),
  figures: z.object({
    /** Confirmed hours, in minutes. */
    minutes: countSchema,
    minutesLastYear: countSchema,
    /** Hours logged and not confirmed. */
    minutesWaiting: countSchema,
    shiftsAttended: countSchema,
    shiftsMissed: countSchema,
    /** Confirmed minutes for each of the last twelve months, oldest first. */
    months: z.array(z.object({ month: z.string(), minutes: countSchema })),
  }),
  updatedAt: timestampSchema,
});

export type Volunteer = z.infer<typeof volunteerSchema>;

export const volunteerInputSchema = z.strictObject({
  personId: idSchema,
  sinceOn: z.iso.date(says(volunteersMessages.givenOn)),
  roleId: idSchema,
  stageId: idSchema,
});

export type VolunteerInput = z.infer<typeof volunteerInputSchema>;

export const volunteerChangeSchema = z.strictObject({
  sinceOn: z.iso.date(says(volunteersMessages.givenOn)),
  note: paragraphs(MAX_NOTE),
});

export type VolunteerChange = z.infer<typeof volunteerChangeSchema>;

export const involvementInputSchema = z.strictObject({ roleId: idSchema, stageId: idSchema });

export type InvolvementInput = z.infer<typeof involvementInputSchema>;

export const moveInputSchema = z.strictObject({
  stageId: idSchema,
  note: paragraphs(1000),
  /** Set once the member has read what is missing and wants to go ahead. */
  goAhead: z.boolean(),
});

export type MoveInput = z.infer<typeof moveInputSchema>;

export const leaveInputSchema = z.strictObject({
  leftOn: z.iso.date(says(volunteersMessages.leftOn)),
  reasonId: idSchema.nullable(),
  /** The ended stage to put every role they are still in at. */
  stageId: idSchema,
});

export type LeaveInput = z.infer<typeof leaveInputSchema>;

/** Everything the organisation has asked for or seen, across its volunteers. */
export const evidenceQuerySchema = z.strictObject({
  state: z.enum(['asked', 'soon', 'lapsed', 'good', 'missing']).optional(),
  requirement: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type EvidenceQuery = z.infer<typeof evidenceQuerySchema>;

export const evidenceEntrySchema = z.object({
  /** Null for something a role asks for that nobody has recorded yet. */
  id: idSchema.nullable(),
  volunteerId: idSchema,
  person: personSchema,
  requirement: z.object({ id: idSchema, name: z.string(), kind: z.enum(requirementKinds) }),
  state: z.enum([...evidenceStates, 'missing']),
  level: z.string(),
  seenOn: daySchema.nullable(),
  expiresOn: daySchema.nullable(),
});

export type EvidenceEntry = z.infer<typeof evidenceEntrySchema>;

export const evidencePageSchema = z.object({
  counts: z.object({
    asked: countSchema,
    soon: countSchema,
    lapsed: countSchema,
    good: countSchema,
    missing: countSchema,
  }),
  ...pageOf(evidenceEntrySchema).shape,
});

export type EvidencePage = z.infer<typeof evidencePageSchema>;

/** One person's volunteering, for their shared record. Null for someone who never has. */
export const personVolunteeringSchema = z.object({
  volunteer: volunteerSummarySchema.nullable(),
});

export type PersonVolunteering = z.infer<typeof personVolunteeringSchema>;

export const personQuerySchema = z.strictObject({ person: idSchema });

export type PersonQuery = z.infer<typeof personQuerySchema>;
