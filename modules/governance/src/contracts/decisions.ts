// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Decision records: what a group decided, at a meeting or outside one,
// with the outcome in the organisation's own words and, where a vote was
// taken, how it fell: as counts, or as each member's own vote. Where votes
// are named, the counts are worked out from them, and a person who took no
// part because of an interest is recorded as such and not counted. A
// decision is corrected or removed until its meeting's minutes are approved.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { choice, dateSchema, line, paragraphs, timestampSchema, whole } from './schemas.ts';

/** Offered when recording an outcome. Any other word is as good. */
export const suggestedOutcomes = ['Approved', 'Not approved', 'Deferred', 'Noted'] as const;

/** An outcome is the organisation's own words, so these are the ways of saying that nothing was approved. */
const NOT_APPROVED =
  /^(?:noted?|no|none|defer|postpon|adjourn|declin|reject|refus|withdr|turned down|fail|lost|pending)|\bnot (?:approved?|agreed?|to|carried|passed|supported?|accepted)\b/i;

/**
 * Whether a decision approves what it is about, for something that may go
 * ahead only on a board's approval: its outcome does not say otherwise, and
 * the vote, where one was counted, was not lost.
 */
export function decisionApproves(
  outcome: string,
  votes: { readonly for: number; readonly against: number } | null,
): boolean {
  if (NOT_APPROVED.test(outcome.trim())) return false;
  return votes === null || votes.against <= votes.for;
}

const count = whole(0, 500, governanceMessages.votes);

const votesSchema = z.strictObject({ for: count, against: count, abstained: count });

/** `recused` is a member who took no part, usually because of an interest. */
export const voteChoices = ['for', 'against', 'abstained', 'recused'] as const;

export type VoteChoice = (typeof voteChoices)[number];

export const voteChoiceLabels: Readonly<Record<VoteChoice, string>> = {
  for: 'For',
  against: 'Against',
  abstained: 'Abstained',
  recused: 'Took no part',
};

export const MAX_NAMED_VOTES = 100;

/** Organisations one decision may be about. */
export const MAX_SUBJECTS = 20;

const namedVoteSchema = z.strictObject({
  personId: idSchema,
  choice: choice(voteChoices, governanceMessages.voteChoice),
});

export type NamedVoteInput = z.infer<typeof namedVoteSchema>;

/** The counts a list of named votes comes to. A member who took no part is not counted. */
export function tally(votes: readonly { readonly choice: VoteChoice }[]) {
  const of = (wanted: VoteChoice) => votes.filter((vote) => vote.choice === wanted).length;
  return { for: of('for'), against: of('against'), abstained: of('abstained') };
}

const wording = {
  title: line(200, governanceMessages.decisionTitle),
  text: paragraphs(10_000),
  outcome: line(100, governanceMessages.outcome),
  decidedOn: dateSchema,
  votes: votesSchema.nullable(),
  /** Each from the people who sit, or sat, on the group. Empty where votes were not named. */
  namedVotes: z
    .array(namedVoteSchema)
    .max(MAX_NAMED_VOTES)
    .refine(
      (votes) => new Set(votes.map(({ personId }) => personId)).size === votes.length,
      says(governanceMessages.namedVotes),
    ),
  /** The organisations the decision is about, such as an applicant. Named votes are checked against interests in them. */
  subjectIds: z
    .array(idSchema)
    .max(MAX_SUBJECTS)
    .refine((ids) => new Set(ids).size === ids.length, says(governanceMessages.subjects))
    .default([]),
  /**
   * Where the group's rule warns: that the person recording the decision
   * confirms named votes from members with a declared interest in one of
   * those organisations.
   */
  conflictsConfirmed: z.boolean().default(false),
};

/** Recording a decision of a group, at one of its meetings or outside one. */
export const decisionInputSchema = z.strictObject({
  boardId: idSchema,
  meetingId: idSchema.nullable(),
  ...wording,
});

export type DecisionInput = z.infer<typeof decisionInputSchema>;

/** A decision stays with its group and meeting. */
export const decisionUpdateSchema = z.strictObject(wording);

export type DecisionUpdate = z.infer<typeof decisionUpdateSchema>;

export const decisionSchema = z.object({
  id: idSchema,
  boardId: idSchema,
  meetingId: idSchema.nullable(),
  /** Recorded from a proposal (ADR 0091): its wording, subjects and votes stay as the group had them. */
  proposed: z.boolean(),
  title: z.string(),
  text: z.string(),
  outcome: z.string(),
  decidedOn: dateSchema,
  votes: z.object({ for: z.int(), against: z.int(), abstained: z.int() }).nullable(),
  namedVotes: z.array(
    z.object({
      personId: idSchema,
      /** Null for a person with no name on record, or whose record was erased. */
      personName: z.string().nullable(),
      choice: z.enum(voteChoices),
      /** The member had declared an interest in an organisation the decision is about, on its date or when they answered. */
      declaredInterest: z.boolean(),
    }),
  ),
  subjects: z.array(
    z.object({
      id: idSchema,
      /** Null where the organisation's record is gone. */
      name: z.string().nullable(),
    }),
  ),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Decision = z.infer<typeof decisionSchema>;

/** A group's decisions, latest first. */
export const decisionListSchema = z.object({ decisions: z.array(decisionSchema) });

export type DecisionList = z.infer<typeof decisionListSchema>;

/** The organisation whose decisions to list. */
export const decisionsAboutQuerySchema = z.strictObject({ organisation: idSchema });

/** Every decision about an organisation, in any group, latest first, each with its group's name. */
export const decisionsAboutSchema = z.object({
  decisions: z.array(decisionSchema.extend({ boardName: z.string() })),
});

export type DecisionsAbout = z.infer<typeof decisionsAboutSchema>;
