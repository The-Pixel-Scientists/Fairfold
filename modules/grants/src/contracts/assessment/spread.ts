// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The spread of scores (ADR 0004), under `grants.reviews.assign`, for staff
// only. Only submitted reviews count. A review's weighted total is the sum
// of each criterion's weight times its score over the sum of the weights,
// so it is on the rubric's scale; totals and the figures worked out from
// them are rounded to two decimal places.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { criterionSchema, reviewQuestionSchema } from '../programme/answers.ts';
import { reviewerRefSchema, withheldSchema } from './answers.ts';
import { replySchema, scoreSchema } from './scores.ts';

const stageRefSchema = z.object({ id: idSchema, name: z.string() });

/**
 * A submission at one review stage. `assigned` counts its assignments there
 * that are not conflicted, `submitted` those submitted, and `totals` holds
 * their weighted totals, lowest first. The rest are null until one is.
 */
export const spreadRowSchema = z.object({
  submissionId: idSchema,
  organisation: z.object({ id: idSchema, name: z.string() }),
  stage: stageRefSchema,
  assigned: z.int(),
  submitted: z.int(),
  totals: z.array(z.number()),
  lowest: z.number().nullable(),
  highest: z.number().nullable(),
  range: z.number().nullable(),
  mean: z.number().nullable(),
  /** Why its scores are left out for this reader. Absent when they are not. */
  withheld: withheldSchema.optional(),
});

export type SpreadRow = z.infer<typeof spreadRowSchema>;

/** Every submitted submission in a round with an assignment, one row per review stage. */
export const scoreSpreadSchema = z.object({ submissions: z.array(spreadRowSchema) });

export type ScoreSpread = z.infer<typeof scoreSpreadSchema>;

/** A submission's submitted reviews at each of its review stages, with the stage's criteria in order. */
export const submissionScoresSchema = z.object({
  stages: z.array(
    z.object({
      stage: stageRefSchema,
      criteria: z.array(criterionSchema),
      /** Questions answered in words. Absent from an older server. */
      questions: z.array(reviewQuestionSchema).optional(),
      reviews: z.array(
        z.object({
          assignmentId: idSchema,
          reviewer: reviewerRefSchema,
          submittedAt: z.iso.datetime(),
          weightedTotal: z.number(),
          scores: z.array(scoreSchema),
          replies: z.array(replySchema).optional(),
        }),
      ),
      /**
       * How far apart the highest and lowest totals are, worked out before
       * they are rounded to be shown. Null with none, absent from an older server.
       */
      range: z.number().nullable().optional(),
    }),
  ),
  /** The stages whose scores are left out for this reader, and why. Absent when none are. */
  withheld: z.array(z.object({ stageId: idSchema, because: withheldSchema })).optional(),
});

export type SubmissionScores = z.infer<typeof submissionScoresSchema>;

const spread = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.reviews.assign',
  scope: 'tenant',
} as const;

export const getScoreSpread = defineRoute({
  ...spread,
  method: 'GET',
  path: '/console/rounds/:roundId/score-spread',
  summary: "Read the spread of each submission's weighted totals in a round",
  params: z.strictObject({ roundId: idSchema }),
  responses: { 200: scoreSpreadSchema },
});

export const getSubmissionScores = defineRoute({
  ...spread,
  method: 'GET',
  path: '/console/submissions/:submissionId/scores',
  summary: "Read a submission's submitted scores by reviewer and criterion",
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: submissionScoresSchema },
});

/**
 * One reviewer's load across rounds (issue 182): assignments not
 * conflicted, those submitted, those still open, and those open past their
 * stage's review date. `compared` counts their submitted reviews of a
 * submission someone else also reviewed at the same stage; `difference` is
 * how far their totals sit from the others' on those, as a percentage of the
 * rubric's scale, positive when they score higher. Null until there is one.
 * Both leave out the submissions whose scores are kept from the reader.
 */
export const reviewerLoadSchema = z.object({
  reviewer: reviewerRefSchema,
  assigned: z.int(),
  submitted: z.int(),
  open: z.int(),
  overdue: z.int(),
  conflicted: z.int(),
  /** Days the oldest overdue review is past its date. */
  oldestOverdueDays: z.int().nullable(),
  rounds: z.array(
    z.object({
      roundId: idSchema,
      roundTitle: z.string(),
      /** The round's programme, since two programmes' rounds can share a title. */
      programmeTitle: z.string(),
      assigned: z.int(),
      submitted: z.int(),
      overdue: z.int(),
      /** The soonest review date of an open review. */
      dueOn: z.iso.date().nullable(),
    }),
  ),
  compared: z.int(),
  difference: z.number().nullable(),
});

export type ReviewerLoad = z.infer<typeof reviewerLoadSchema>;

export const reviewerWorkloadSchema = z.object({
  reviewers: z.array(reviewerLoadSchema),
  /** The day overdue is counted from, in the funder's time zone. */
  today: z.iso.date(),
  /** How many scored submissions the comparisons leave out, as their scores are kept from the reader. Absent when none. */
  leftOut: z.int().optional(),
});

export type ReviewerWorkload = z.infer<typeof reviewerWorkloadSchema>;

export const getReviewerWorkload = defineRoute({
  ...spread,
  method: 'GET',
  path: '/console/reviewer-workload',
  summary:
    "Read each reviewer's assigned, submitted and overdue reviews across rounds, and how their scores compare",
  query: z.strictObject({ programmeId: idSchema.optional() }),
  responses: { 200: reviewerWorkloadSchema },
});

export const spreadRoutes = { getScoreSpread, getSubmissionScores, getReviewerWorkload } as const;
