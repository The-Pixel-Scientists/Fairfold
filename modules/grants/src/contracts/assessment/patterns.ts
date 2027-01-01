// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a round's scores compare (ADR 0129), under `grants.reviews.assign`, for
// staff only: each application by criterion, each reviewer by application,
// and how high or low each reviewer marks. Only submitted reviews of
// applications still submitted count.
//
// Every total is given twice: as the reviewer gave it, and with their own
// adjustment added. The adjusted ones are here whether or not the stage uses
// them, so that a funder can see what the choice would do; `adjusting` says
// whether it is made. No score is ever changed.
//
// An application whose scores are kept from the reader is `withheld`: it says
// that reviews are in and nothing about them. Every other figure is worked out
// without it, so nothing here can be used to work back to it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { criterionSchema } from '../programme/answers.ts';
import { reviewerRefSchema, withheldSchema } from './answers.ts';

/** One application's scores on one criterion, across its submitted reviews. */
export const criterionPatternSchema = z.object({
  criterionId: idSchema,
  mean: z.number(),
  lowest: z.int(),
  highest: z.int(),
});

export const applicationPatternSchema = z.object({
  submissionId: idSchema,
  organisation: z.object({ id: idSchema, name: z.string() }),
  assigned: z.int(),
  submitted: z.int(),
  /** The reviewers with a review of it still to submit. */
  waitingFor: z.array(idSchema),
  /** Why nothing below is given to this reader. Absent when it is. */
  withheld: withheldSchema.optional(),
  criteria: z.array(criterionPatternSchema),
  /** Each submitted review's weighted total, as given and with its reviewer's adjustment. */
  reviews: z.array(
    z.object({ membershipId: idSchema, total: z.number(), adjusted: z.number().nullable() }),
  ),
  mean: z.number().nullable(),
  /** The mean of the adjusted totals; one that has no adjustment counts as given. Null when the stage has too few scores. */
  adjustedMean: z.number().nullable(),
  /**
   * How far apart its highest and lowest totals are, as given and adjusted:
   * worked out before the totals are rounded to be shown, so not always the
   * difference between the two shown. Null where the mean beside it is.
   */
  range: z.number().nullable(),
  adjustedRange: z.number().nullable(),
  /**
   * Its place from the highest mean, 1 first, and from the highest adjusted
   * mean. Places are settled before the means are rounded to be shown. Null
   * where that mean is.
   */
  place: z.int().nullable(),
  adjustedPlace: z.int().nullable(),
});

export type ApplicationPattern = z.infer<typeof applicationPatternSchema>;

export const reviewerPatternSchema = z.object({
  reviewer: reviewerRefSchema,
  reviews: z.int(),
  /** Their reviews of applications that someone else also reviewed here. */
  shared: z.int(),
  /** How far their totals sit above the others' on those, on average; negative is below. Null with none. */
  difference: z.number().nullable(),
  /** The points added to each of their totals to allow for that; negative takes away. Null when there is too little to go on. */
  adjustment: z.number().nullable(),
});

export type ReviewerPattern = z.infer<typeof reviewerPatternSchema>;

export const stagePatternsSchema = z.object({
  stage: z.object({ id: idSchema, name: z.string() }),
  /** Whether the funder has chosen to use adjusted scores at this stage. */
  adjusting: z.boolean(),
  /** When the stage last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
  /** Whether there are enough scores for an adjustment to mean anything. */
  enough: z.boolean(),
  /** Whether there are too many reviewers to work one out, which also leaves `enough` false. */
  tooMany: z.boolean(),
  /** What "enough" takes: this many reviewers, each with this many shared reviews, and no more than `most` of them. */
  needs: z.object({ reviewers: z.int(), shared: z.int(), most: z.int() }),
  /** Groups of reviewers with no application in common. Above one, scores are evened out inside each alone. */
  groups: z.int(),
  /** Whether the same reviewers scored every application, so an adjustment cannot change their order. */
  sameForAll: z.boolean(),
  /** The lowest and highest weighted total the rubric can give. */
  scale: z.object({ min: z.number(), max: z.number() }),
  criteria: z.array(criterionSchema),
  /** By name. */
  reviewers: z.array(reviewerPatternSchema),
  /** By the applicant's name. */
  applications: z.array(applicationPatternSchema),
});

export type StagePatterns = z.infer<typeof stagePatternsSchema>;

/** The round's stages that have a rubric and an assignment, in order. */
export const scorePatternsSchema = z.object({ stages: z.array(stagePatternsSchema) });

export type ScorePatterns = z.infer<typeof scorePatternsSchema>;

export const getScorePatterns = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.reviews.assign',
  scope: 'tenant',
  method: 'GET',
  path: '/console/rounds/:roundId/score-patterns',
  summary:
    "Read how a round's scores compare: by criterion, by reviewer, and as given beside adjusted",
  params: z.strictObject({ roundId: idSchema }),
  responses: { 200: scorePatternsSchema },
});
