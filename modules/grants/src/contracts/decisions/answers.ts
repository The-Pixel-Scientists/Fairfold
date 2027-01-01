// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the decision routes answer (ADR 0004, architecture rule 8). These
// are staff answers only: the applicant sees a decision through
// applicantOutcome(), and only once it is released.

import { idSchema } from '@pixel-scientists/domain';
import { moneySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { withheldSchema } from '../assessment/answers.ts';
import { boardDecisionSchema } from '../programme/case.ts';
import { outcomeSchema } from '../programme/lists.ts';
import { sameNumberSchema } from '../submissions/answers.ts';
import { decisionEmailStatusSchema } from './lists.ts';
import { decisionReasonSchema } from './reasons.ts';

/** A recorded decision. `amount` is set exactly when accepted; `releasedAt` is null until released. */
export const decisionSchema = z.object({
  outcome: outcomeSchema,
  amount: moneySchema.nullable(),
  recordedAt: z.iso.datetime(),
  releasedAt: z.iso.datetime().nullable(),
  /** What the payments scheduled add up to, where that is more than the decision awards. Absent where they fit. */
  overScheduled: moneySchema.optional(),
  /** What the award is worth now, where a variation has changed it since (#1080). */
  amountNow: moneySchema.optional(),
  /** Why there is no award, as keys in the organisation's list (ADR 0115). Staff's alone. Absent from an older server. */
  reasons: z.array(z.string()).optional(),
  /** What the applicant reads once it is released; empty when nothing was written. Absent from an older server. */
  feedback: z.string().optional(),
  /** When the feedback last changed since the release. Absent where it has not. */
  feedbackChangedAt: z.iso.datetime().optional(),
  /** When the decision, its reasons or its feedback last changed. Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type Decision = z.infer<typeof decisionSchema>;

/**
 * Where an award stands with the organisation's delegated authority (#334):
 *
 * - `own`: whoever recorded it holds the authority alone.
 * - `not_asked`, `waiting`, `approved`, `rejected`, `withdrawn`: it needs
 *   approval from the holders, and this is where its request stands.
 * - `board`: a board decides awards of this size, and no decision of one of
 *   its `boards` is linked yet. `board_linked`: one is.
 * - `nobody`: there are rules for awards and none in force covers it.
 *
 * Only `ready` ones may be released.
 */
export const awardAuthorityStates = [
  'own',
  'not_asked',
  'waiting',
  'approved',
  'rejected',
  'withdrawn',
  'board',
  'board_linked',
  'nobody',
] as const;

export type AwardAuthorityState = (typeof awardAuthorityStates)[number];

export const awardAuthoritySchema = z.object({
  state: z.enum(awardAuthorityStates),
  ready: z.boolean(),
  /** The latest approval request, where one was asked. */
  requestId: idSchema.nullable(),
  /** How many must approve, where a role or team holds it. */
  approvers: z.int().nullable(),
  /** The roles and teams whose members may approve it, by name. */
  holders: z.array(z.string()),
  /** The boards that decide it, where only boards hold it. */
  boards: z.array(z.object({ id: idSchema, name: z.string() })),
  /** The board's decision the award names; null when none, or Governance no longer has it. */
  boardDecision: boardDecisionSchema.nullable(),
});

export type AwardAuthority = z.infer<typeof awardAuthoritySchema>;

/** The same once the board's decision is named, with when the decision last changed (ADR 0089). */
export const namedBoardDecisionSchema = awardAuthoritySchema.extend({
  updatedAt: z.iso.datetime().optional(),
});

export type NamedBoardDecision = z.infer<typeof namedBoardDecisionSchema>;

/**
 * A submission as the decisions page shows it. `meanScore` is the mean of
 * the weighted totals of its submitted reviews in the round, to two decimal
 * places, null when `reviews` is 0. `email` is null until the decision is
 * released.
 */
export const decisionRowSchema = z.object({
  submissionId: idSchema,
  organisation: z.object({ id: idSchema, name: z.string() }),
  stage: z.object({ id: idSchema, name: z.string() }),
  meanScore: z.number().nullable(),
  /**
   * The same mean allowing for how high or low each reviewer marks, where the
   * round uses adjusted scores (ADR 0129). Null or absent where it does not,
   * or has too few scores for it.
   */
  adjustedScore: z.number().nullable().optional(),
  /** Why its scores are left out for this reader. Absent when they are not. */
  withheld: withheldSchema.optional(),
  reviews: z.int(),
  /** How many of those were submitted before the applicant changed their answers. Absent when none was. */
  reviewsBeforeChange: z.int().optional(),
  /** Reviews assigned and not submitted. They close when the decision is released. Absent when there are none. */
  reviewsOpen: z.int().optional(),
  /**
   * The same score as it stood when the decision was recorded, where reviews
   * have come in since. Absent where none has, or its scores are left out.
   */
  whenDecided: z.object({ meanScore: z.number().nullable(), reviews: z.int() }).optional(),
  /** The offer was withdrawn, so its award is not in the round's total. Absent where it stands. */
  offerWithdrawn: z.literal(true).optional(),
  /** The amount they asked for, or their budget where the form asks for no amount. Null with neither, absent from an older server. */
  amountAsked: moneySchema.nullable().optional(),
  /** What the budget they sent adds up to. Null with no budget, absent from an older server. */
  budget: moneySchema.nullable().optional(),
  /** Other organisations with the same registered number. Absent when there are none. */
  sameNumber: z.array(sameNumberSchema).optional(),
  decision: decisionSchema.nullable(),
  email: decisionEmailStatusSchema.nullable(),
  /**
   * An unreleased award's standing with the delegated authority; null for
   * any other decision, or where no rule governs awards (#334).
   */
  authority: awardAuthoritySchema.nullable(),
});

export type DecisionRow = z.infer<typeof decisionRowSchema>;

/**
 * A round's submitted submissions, the highest mean score first, then
 * those with none; where adjusted scores are in use, by those. `awarded` adds up every accepted amount, released or
 * not, to compare with the budget; going over is shown, not refused.
 * `unsentEmails` counts the round's emails waiting to send or not sent.
 */
export const decisionListSchema = z.object({
  round: z.object({
    id: idSchema,
    title: z.string(),
    budget: moneySchema,
    awardMinimum: moneySchema,
    awardMaximum: moneySchema,
  }),
  submissions: z.array(decisionRowSchema),
  /**
   * Whether a stage of the round uses adjusted scores, and what stops them
   * being worked out, if anything does. `in_part` is when one stage's are
   * and another's scores count as given. Absent when none uses them.
   */
  adjustedScores: z.enum(['in_use', 'in_part', 'too_few', 'too_many']).optional(),
  awarded: moneySchema,
  unsentEmails: z.int(),
  /** The organisation's reasons for giving no award, those it has switched off too. Absent from an older server. */
  reasons: z.array(decisionReasonSchema).optional(),
});

export type DecisionList = z.infer<typeof decisionListSchema>;

/** How many decisions were recorded or changed. */
export const recordedSchema = z.object({ recorded: z.int() });

export type Recorded = z.infer<typeof recordedSchema>;

/** A decision's email as the applicant would get it, from the programme's latest template for its outcome. */
export const emailPreviewSchema = z.object({ subject: z.string(), body: z.string() });

export type EmailPreview = z.infer<typeof emailPreviewSchema>;

/**
 * What one request did with a round's emails: how many it sent, how many
 * failed, and how many it left waiting to send, past the 500 a request
 * sends (ADR 0020).
 */
export const emailDeliverySchema = z.object({
  sent: z.int(),
  failed: z.int(),
  pending: z.int(),
});

export type EmailDelivery = z.infer<typeof emailDeliverySchema>;

/** How many decisions were released, and what became of their emails. */
export const releaseResultSchema = emailDeliverySchema.extend({ released: z.int() });

export type ReleaseResult = z.infer<typeof releaseResultSchema>;
