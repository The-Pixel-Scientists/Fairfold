// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Continuing professional development: a member's plan for the year, what
// they did, the evidence they keep with it, and the organisation's reviews
// of a sample of members. Hours or points are what the member logged; a
// person decides whether a review is met.

import { idSchema } from '@pixel-scientists/domain';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { memberLabelSchema } from './members.ts';
import { membershipMessages, says } from './messages.ts';
import {
  choice,
  countSchema,
  cursorSchema,
  daySchema,
  line,
  namedSchema,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { developmentAmountSchema, MAX_GRADES } from './settings.ts';

export const reviewStatuses = ['asked', 'sent', 'returned', 'met', 'not_met', 'excused'] as const;

export type ReviewStatus = (typeof reviewStatuses)[number];

export const MAX_SAMPLE = 1000;
/** The most files one activity holds. */
export const MAX_EVIDENCE = 5;

export const goalInputSchema = z.strictObject({
  words: line(300, membershipMessages.goal),
  how: paragraphs(1000),
  dueOn: z.iso.date(says(membershipMessages.goalDue)).nullable(),
  /** The day it was done, or null while it is still to do. */
  doneOn: z.iso.date(says(membershipMessages.goalDone)).nullable(),
  cameOfIt: paragraphs(1000),
});

export type GoalInput = z.infer<typeof goalInputSchema>;

export const goalSchema = z.object({
  ...goalInputSchema.shape,
  id: idSchema,
  words: z.string(),
  dueOn: daySchema.nullable(),
  doneOn: daySchema.nullable(),
  /** When it last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Goal = z.infer<typeof goalSchema>;

export const planInputSchema = z.strictObject({
  aims: paragraphs(4000),
  /** Written at the end of the year. */
  lookingBack: paragraphs(4000),
});

export type PlanInput = z.infer<typeof planInputSchema>;

export const activityInputSchema = z.strictObject({
  doneOn: z.iso.date(says(membershipMessages.doneOn)),
  kindId: idSchema,
  title: line(200, membershipMessages.activityTitle),
  amount: developmentAmountSchema,
  learned: paragraphs(4000),
  goalId: idSchema.nullable(),
  /** The place at an event it came from, when they log one from their events. */
  bookingId: idSchema.nullable(),
});

export type ActivityInput = z.infer<typeof activityInputSchema>;

export const evidenceSchema = fileViewSchema;

export const activitySchema = z.object({
  id: idSchema,
  doneOn: daySchema,
  kind: namedSchema,
  title: z.string(),
  amount: z.number(),
  learned: z.string(),
  goalId: idSchema.nullable(),
  fromEvent: z.boolean(),
  files: z.array(evidenceSchema),
  /** When it last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Activity = z.infer<typeof activitySchema>;

/** One development year: what was planned, what was done, and how it adds up. */
export const developmentYearSchema = z.object({
  startsOn: daySchema,
  endsOn: daySchema,
  unit: z.string(),
  done: z.number(),
  target: z.number().nullable(),
  byKind: z.array(z.object({ kind: z.string(), amount: z.number() })),
  plan: z
    .object({
      aims: z.string(),
      lookingBack: z.string(),
      goals: z.array(goalSchema),
      /** When the plan's own words last changed. Each goal has its own time. */
      updatedAt: timestampSchema,
    })
    .nullable(),
  activities: z.array(activitySchema),
});

export type DevelopmentYear = z.infer<typeof developmentYearSchema>;

export const developmentYearQuerySchema = z.strictObject({
  /** The year the development year starts in; the current one when left out. */
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});

export type DevelopmentYearQuery = z.infer<typeof developmentYearQuerySchema>;

export const developmentRowSchema = z.object({
  member: memberLabelSchema,
  grade: z.string(),
  done: z.number(),
  target: z.number().nullable(),
  activities: countSchema,
  hasPlan: z.boolean(),
  /** Their part in the latest review, if they were in it. */
  review: z.enum(reviewStatuses).nullable(),
});

export type DevelopmentRow = z.infer<typeof developmentRowSchema>;

export const developmentQuerySchema = z.strictObject({
  year: z.int().min(2000).max(2100).optional(),
  words: z.string().trim().max(100).optional(),
  grade: idSchema.optional(),
  /** `none` for those who have logged nothing. */
  progress: z.enum(['met', 'behind', 'none']).optional(),
  cursor: cursorSchema.optional(),
});

export type DevelopmentQuery = z.infer<typeof developmentQuerySchema>;

export const developmentPageSchema = z.object({
  ...pageOf(developmentRowSchema).shape,
  startsOn: daySchema,
  endsOn: daySchema,
  unit: z.string(),
  /** Of those with a target, how many have reached it. */
  met: countSchema,
  withTarget: countSchema,
});

export type DevelopmentPage = z.infer<typeof developmentPageSchema>;

const reviewShape = {
  id: idSchema,
  title: z.string(),
  startsOn: daySchema,
  endsOn: daySchema,
  replyBy: daySchema,
  closed: z.boolean(),
  sampled: countSchema,
  waiting: countSchema,
  toCheck: countSchema,
  met: countSchema,
  notMet: countSchema,
  excused: countSchema,
};

export const reviewSummarySchema = z.object(reviewShape);

export type ReviewSummary = z.infer<typeof reviewSummarySchema>;

export const reviewListSchema = z.object({ reviews: z.array(reviewSummarySchema) });

export type ReviewList = z.infer<typeof reviewListSchema>;

export const reviewMemberSchema = z.object({
  id: idSchema,
  member: memberLabelSchema,
  rank: z.int(),
  status: z.enum(reviewStatuses),
  sentAt: timestampSchema.nullable(),
  done: z.number(),
  target: z.number().nullable(),
  files: countSchema,
  answer: z.string(),
  note: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: timestampSchema.nullable(),
  /** For a record that was sent back and has come in again: what was asked, and what changed since. */
  sentBack: z
    .object({ at: timestampSchema, question: z.string(), changes: z.array(z.string()) })
    .nullable(),
  /** What in the record is worth a second look, in words. */
  pointedOut: z.array(z.string()),
  updatedAt: timestampSchema,
});

export type ReviewMember = z.infer<typeof reviewMemberSchema>;

export const reviewSchema = z.object({
  ...reviewShape,
  words: z.string(),
  grades: z.array(z.string()),
  skipYears: z.int(),
  /** How the sample was drawn, so anyone can draw it again. */
  method: z.string(),
  seed: z.string(),
  requested: countSchema,
  population: countSchema,
  unit: z.string(),
  members: z.array(reviewMemberSchema),
});

export type Review = z.infer<typeof reviewSchema>;

/** Who a review would draw from, before it is drawn. */
export const reviewPoolSchema = z.object({ members: countSchema });

const sampleShape = {
  /** The year the development year starts in. */
  year: z.int(says(membershipMessages.reviewYear)).min(2000).max(2100),
  /** The grades it draws from. None means every grade with a target. */
  gradeIds: z.array(idSchema).max(MAX_GRADES),
  /** Leaves out anyone in a review this many years back. */
  skipYears: z
    .int(says(membershipMessages.skipYears))
    .min(0, says(membershipMessages.skipYears))
    .max(10, says(membershipMessages.skipYears)),
};

export const reviewPoolInputSchema = z.strictObject(sampleShape);

export type ReviewPoolInput = z.infer<typeof reviewPoolInputSchema>;

export const reviewInputSchema = z.strictObject({
  ...sampleShape,
  title: line(120, membershipMessages.reviewTitle),
  size: z
    .int(says(membershipMessages.reviewSize))
    .min(1, says(membershipMessages.reviewSize))
    .max(MAX_SAMPLE, says(membershipMessages.reviewSize)),
  /** What the members in it are asked for. */
  words: paragraphs(2000),
  replyBy: z.iso.date(says(membershipMessages.replyBy)),
});

export type ReviewInput = z.infer<typeof reviewInputSchema>;

export const decideReviewSchema = z.strictObject({
  outcome: choice(['met', 'not_met', 'returned', 'excused'], membershipMessages.reviewOutcome),
  /** What the member reads. */
  answer: paragraphs(1000),
  /** For staff alone. */
  note: paragraphs(2000),
});

export type DecideReview = z.infer<typeof decideReviewSchema>;
