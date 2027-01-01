// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ratings and scorecards (ADRs 0126 and 0127).
//
// - A grant's rating is worked out when it is read (rating.ts). Staff may
//   set it by hand instead, with a reason, until a day they choose. After
//   that day the worked-out rating counts again, so nobody's old view of a
//   grant outlives them. Each one set is kept.
// - The scorecard puts every programme with a live grant side by side: how
//   many of its grants are red, amber and green, what each check found, and
//   four measures of how it runs, each with the figure before it.
// - Every count is of grants the register lists with the same filters, so a
//   figure always opens the grants behind it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema, inOurWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { checkResultSchema, ratingCheckSchema, ratings, ratingSchema } from './rating.ts';
import { ratingRulesInputSchema, savedRatingRulesSchema, scorecardMeasureSchema } from './rules.ts';

export const ratingMessages = {
  rating: 'Choose red, amber or green.',
  reason: 'Say why, so that whoever reads the rating knows.',
  reasonTooLong: 'Keep the reason to 500 characters or fewer.',
  hidden: 'Remove hidden characters.',
  until: 'Choose the last day this rating counts.',
  untilPast: 'Choose today or a later day.',
  untilFar: 'Choose a day within the next year.',
  notLive: 'Only a live grant has a rating.',
  erased:
    'The applicant’s personal data was erased, so no reason can be written on this grant. Its worked-out rating still counts.',
  /** In place of a reason that was taken away with the applicant's personal data. */
  reasonErased: 'The reason was erased with the applicant’s personal data',
} as const;

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

export const ratingByHandInputSchema = z.strictObject({
  rating: z.enum(ratings, inOurWords(ratingMessages.rating)),
  reason: z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .refine((value) => value !== '', { ...inOurWords(ratingMessages.reason), abort: true })
    .refine((value) => value.length <= 500, {
      ...inOurWords(ratingMessages.reasonTooLong),
      abort: true,
    })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), inOurWords(ratingMessages.hidden)),
  /** The last day it counts. */
  until: z.iso.date(inOurWords(ratingMessages.until)),
});

export type RatingByHandInput = z.input<typeof ratingByHandInputSchema>;

export const ratingByHandSchema = z.object({
  rating: ratingSchema,
  reason: z.string(),
  until: z.iso.date(),
  by: z.string().nullable(),
  at: z.iso.datetime(),
});

export type RatingByHand = z.infer<typeof ratingByHandSchema>;

export const grantRatingSchema = z.object({
  /** The rating that counts: the one set by hand while there is one, or the one worked out. Null is not rated. */
  rating: ratingSchema.nullable(),
  /** What the checks come to, whoever has set what. */
  workedOut: ratingSchema.nullable(),
  /** Every check that is on, in order. */
  checks: z.array(checkResultSchema),
  byHand: ratingByHandSchema.nullable(),
});

export type GrantRating = z.infer<typeof grantRatingSchema>;

export const submissionRatingSchema = z.object({
  /** Null for a grant that is not live. */
  current: grantRatingSchema.nullable(),
  /** Every rating set by hand, newest first. `endedOn` is the day staff went back to the worked-out one early. */
  history: z.array(ratingByHandSchema.extend({ endedAt: z.iso.datetime().nullable() })),
  /** When a rating was last set or cleared by hand, or when the application was begun (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type SubmissionRating = z.infer<typeof submissionRatingSchema>;

const count = z.int().nonnegative();

/** How many grants have each rating. `none` are live grants with nothing to check. */
export const ratingCountsSchema = z.object({
  red: count,
  amber: count,
  green: count,
  none: count,
});

export type RatingCounts = z.infer<typeof ratingCountsSchema>;

export const measureResultSchema = z.object({
  measure: scorecardMeasureSchema,
  /** Null where there is nothing to measure. */
  rating: ratingSchema.nullable(),
  /** The figure, as a whole percentage. */
  value: z.int().nullable(),
  /** What the figure is made of, such as "41 of 52 reports", or why there is none. */
  words: z.string(),
  /** The same figure for the time before, to compare with; null where there was nothing to measure. */
  before: z.object({ value: z.int(), when: z.string() }).nullable(),
});

export type MeasureResult = z.infer<typeof measureResultSchema>;

export const scorecardRowSchema = z.object({
  /** Null for every programme together. */
  id: idSchema.nullable(),
  title: z.string(),
  live: count,
  /** What its live grants are worth and what has been paid on them, in the base currency. */
  awardedMinor: count,
  paidMinor: count,
  /** The reddest of its measures; null with none to go on. */
  rating: ratingSchema.nullable(),
  counts: ratingCountsSchema,
  measures: z.array(measureResultSchema),
  /** For each check that is on: the live grants with something to check, and how many are amber and red. */
  checks: z.array(z.object({ check: ratingCheckSchema, checked: count, amber: count, red: count })),
});

export type ScorecardRow = z.infer<typeof scorecardRowSchema>;

export const scorecardSchema = z.object({
  today: z.iso.date(),
  /** The funder's base currency, which the amounts are in. */
  currency: currencySchema,
  /** Currencies with no exchange rate recorded yet, whose grants are left out of the amounts. */
  missingRates: z.array(currencySchema),
  /** Every grant asked about, together. */
  all: scorecardRowSchema,
  /** Each programme with a live grant, by name. */
  programmes: z.array(scorecardRowSchema),
  /** The ratings at the end of each of the last 11 months, oldest first, and today, by the rules set now. */
  months: z.array(ratingCountsSchema.extend({ day: z.iso.date() })),
});

export type Scorecard = z.infer<typeof scorecardSchema>;

const staff = { audience: 'console', module: 'grants', scope: 'tenant' } as const;
const read = { ...staff, permission: 'grants.applications.read' } as const;
const submission = z.strictObject({ submissionId: idSchema });

/** Totals and no grant's name or reason, so it needs no more than How grants are doing (issue 569). */
export const getScorecard = defineRoute({
  ...staff,
  permission: 'grants.progress.read',
  method: 'GET',
  path: '/console/scorecard',
  summary: "Every programme's live grants by rating, what each check found and how it measures up",
  query: z.strictObject({ programme: idSchema.optional() }),
  responses: { 200: scorecardSchema },
});

export const getGrantRating = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/rating',
  summary: "A live grant's rating, the checks that gave it and every rating set by hand",
  params: submission,
  responses: { 200: submissionRatingSchema },
});

export const setGrantRating = defineRoute({
  ...staff,
  permission: 'grants.applications.triage',
  method: 'PUT',
  path: '/console/submissions/:submissionId/rating',
  refusesStale: true,
  summary: "Set a live grant's rating by hand until a day, with the reason",
  params: submission,
  body: ratingByHandInputSchema,
  responses: { 200: submissionRatingSchema },
});

export const clearGrantRating = defineRoute({
  ...staff,
  permission: 'grants.applications.triage',
  method: 'DELETE',
  path: '/console/submissions/:submissionId/rating',
  summary: "Go back to a grant's worked-out rating",
  params: submission,
  responses: { 200: submissionRatingSchema },
});

export const getRatingRules = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/rating-rules',
  summary: 'When a grant and a programme turn amber and red',
  responses: { 200: savedRatingRulesSchema },
});

export const setRatingRules = defineRoute({
  ...staff,
  permission: 'grants.programmes.manage',
  method: 'PUT',
  path: '/console/rating-rules',
  summary: 'Say when a grant and a programme turn amber and red',
  body: ratingRulesInputSchema,
  refusesStale: true,
  responses: { 200: savedRatingRulesSchema },
});

export const ratingRoutes = {
  getScorecard,
  getGrantRating,
  setGrantRating,
  clearGrantRating,
  getRatingRules,
  setRatingRules,
} as const;
