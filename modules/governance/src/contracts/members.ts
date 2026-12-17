// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Seats: who sits on a group, in what role and for what term. The person
// is one from the shared record, chosen by search, never typed. The role is
// the organisation's own word. A person holds one open seat on a group at a
// time; an ended seat stays as the record of the term.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { dateSchema, line, timestampSchema } from './schemas.ts';

/** Offered when adding a member. Any other word is as good. */
export const suggestedMemberRoles = [
  'Chair',
  'Vice chair',
  'Treasurer',
  'Secretary',
  'Member',
  'Observer',
] as const;

const term = {
  role: line(100, governanceMessages.memberRole),
  startedOn: dateSchema.nullable(),
  endedOn: dateSchema.nullable(),
  /** When the term of office ends, for a reminder before it does (migration 0308). */
  termEndsOn: dateSchema.nullable().default(null),
};

type Term = { startedOn: string | null; endedOn: string | null; termEndsOn: string | null };

/** ISO dates compare as text. */
const inOrder = ({ startedOn, endedOn }: Term) =>
  startedOn === null || endedOn === null || endedOn >= startedOn;
const termProblem = { ...says(governanceMessages.term), path: ['endedOn'] };
const endsInOrder = ({ startedOn, termEndsOn }: Term) =>
  startedOn === null || termEndsOn === null || termEndsOn >= startedOn;
const termEndsProblem = { ...says(governanceMessages.termEnds), path: ['termEndsOn'] };

/** Giving a person a seat on a group. */
export const memberInputSchema = z
  .strictObject({ personId: idSchema, ...term })
  .refine(inOrder, termProblem)
  .refine(endsInOrder, termEndsProblem);

export type MemberInput = z.infer<typeof memberInputSchema>;

/** A seat stays with its person and its group. */
export const memberUpdateSchema = z
  .strictObject(term)
  .refine(inOrder, termProblem)
  .refine(endsInOrder, termEndsProblem);

export type MemberUpdate = z.infer<typeof memberUpdateSchema>;

export const memberSchema = z.object({
  id: idSchema,
  boardId: idSchema,
  personId: idSchema,
  /** Null for a person with no name on record, or whose record was erased. */
  personName: z.string().nullable(),
  role: z.string(),
  startedOn: dateSchema.nullable(),
  endedOn: dateSchema.nullable(),
  termEndsOn: dateSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Member = z.infer<typeof memberSchema>;

/** A group's seats: open ones first, then ended ones, latest first. */
export const memberListSchema = z.object({ members: z.array(memberSchema) });

export type MemberList = z.infer<typeof memberListSchema>;

/** The person whose seats to list. */
export const seatsQuerySchema = z.strictObject({ person: idSchema });

/** Every seat one person holds or held, in any group, each with its group's name. */
export const seatListSchema = z.object({
  seats: z.array(memberSchema.extend({ boardName: z.string() })),
});

export type SeatList = z.infer<typeof seatListSchema>;
