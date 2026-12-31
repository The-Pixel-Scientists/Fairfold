// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register (#394, ADR 0069). A risk is judged by its likelihood
// and its impact. Reviewing one records how it was judged that day, with a
// note, and says when to look again, so the register can be drawn as it
// stood at the end of any month. A closed risk keeps its ratings and can be
// opened again.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { registerSettingsSchema, riskBands } from './registers.ts';
import {
  choice,
  dateSchema,
  line,
  namedSchema,
  pagedFields,
  pageSchema,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

export const RISK_PAGE_SIZE = 50;
/** How many month ends the picture over time shows, this month's to date included. */
export const RISK_MONTHS = 12;

export const riskResponses = ['reduce', 'accept', 'share', 'avoid'] as const;
export type RiskResponse = (typeof riskResponses)[number];
export const riskResponseLabels: Readonly<Record<RiskResponse, string>> = {
  reduce: 'Reduce it',
  accept: 'Accept it',
  share: 'Share or insure it',
  avoid: 'Avoid it',
};

/** What needs doing, each a filter on the list. */
export const riskNeeds = {
  overdue: 'Review overdue',
  no_owner: 'Nobody owns it',
  above_target: 'Above its target',
} as const;
export type RiskNeed = keyof typeof riskNeeds;
const needs = Object.keys(riskNeeds) as [RiskNeed, ...RiskNeed[]];

const levelSchema = z.int().min(1).max(5);

const details = {
  title: line(200, governanceMessages.riskTitle),
  description: paragraphs(4000),
  category: line(100, governanceMessages.category),
  ownerId: idSchema.nullable(),
  boardId: idSchema.nullable(),
  response: choice(riskResponses, governanceMessages.status),
  controls: paragraphs(4000),
  targetLikelihood: levelSchema.nullable(),
  targetImpact: levelSchema.nullable(),
  identifiedOn: dateSchema,
} as const;

const whole = (input: { targetLikelihood: number | null; targetImpact: number | null }) =>
  (input.targetLikelihood === null) === (input.targetImpact === null);
const wholeProblem = { ...says(governanceMessages.target), path: ['targetImpact'] };

export const riskInputSchema = z
  .strictObject({
    ...details,
    likelihood: levelSchema,
    impact: levelSchema,
    /** Left out, the organisation's usual time from today. */
    nextReviewOn: dateSchema.nullable(),
  })
  .refine(whole, wholeProblem);
export type RiskInput = z.infer<typeof riskInputSchema>;

/** Its likelihood and impact change only by a review. */
export const riskUpdateSchema = z.strictObject(details).refine(whole, wholeProblem);
export type RiskUpdate = z.infer<typeof riskUpdateSchema>;

export const riskReviewSchema = z.strictObject({
  likelihood: levelSchema,
  impact: levelSchema,
  note: paragraphs(2000),
  nextReviewOn: dateSchema.nullable(),
});
export type RiskReview = z.infer<typeof riskReviewSchema>;

export const riskCloseSchema = z.strictObject({
  reason: paragraphs(2000).refine((value) => value !== '', says(governanceMessages.closeReason)),
});
export type RiskClose = z.infer<typeof riskCloseSchema>;

export const riskQuerySchema = z.strictObject({
  search: z.string().trim().max(100, says(governanceMessages.searchTooLong)).optional(),
  state: z.enum(['open', 'closed']).optional(),
  band: z.enum(riskBands).optional(),
  category: z.string().max(100).optional(),
  board: idSchema.optional(),
  owner: idSchema.optional(),
  need: z.enum(needs).optional(),
  /** A square of the grid: likelihood then impact, such as `4-5`. */
  place: z
    .string()
    .regex(/^[1-5]-[1-5]$/)
    .optional(),
  page: pageSchema,
});
export type RiskQuery = z.infer<typeof riskQuerySchema>;

export const riskRowSchema = z.object({
  id: idSchema,
  title: z.string(),
  category: z.string(),
  owner: namedSchema.nullable(),
  board: namedSchema.nullable(),
  likelihood: levelSchema,
  impact: levelSchema,
  score: z.int(),
  band: z.enum(riskBands),
  /** How far the score moved at the last review that changed it; nought if none did. */
  moved: z.int(),
  targetScore: z.int().nullable(),
  nextReviewOn: dateSchema.nullable(),
  overdue: z.boolean(),
  openTasks: z.int().min(0),
  closedOn: dateSchema.nullable(),
});
export type RiskRow = z.infer<typeof riskRowSchema>;

const countsSchema = z.object({ high: z.int(), medium: z.int(), low: z.int() });

export const riskListSchema = z.object({
  today: dateSchema,
  settings: registerSettingsSchema,
  risks: z.array(riskRowSchema),
  ...pagedFields,
  /** Of every open risk, whatever the filters. */
  figures: countsSchema.extend({
    open: z.int(),
    closed: z.int(),
    overdue: z.int(),
    noOwner: z.int(),
    aboveTarget: z.int(),
  }),
  /** Open risks at each likelihood and impact that has any. */
  grid: z.array(z.object({ likelihood: levelSchema, impact: levelSchema, count: z.int() })),
  /** Open risks by band at the end of each month, oldest first, and today. */
  picture: z.array(countsSchema.extend({ on: dateSchema })),
  /** When what counts as high or medium last changed in that time, or null. */
  levelsChangedOn: dateSchema.nullable(),
  /** For the filters: what the register uses. */
  categories: z.array(z.string()),
  owners: z.array(namedSchema),
  boards: z.array(namedSchema),
});
export type RiskList = z.infer<typeof riskListSchema>;

export const riskSchema = riskRowSchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  settings: registerSettingsSchema,
  today: dateSchema,
  description: z.string(),
  response: z.enum(riskResponses),
  controls: z.string(),
  targetLikelihood: levelSchema.nullable(),
  targetImpact: levelSchema.nullable(),
  identifiedOn: dateSchema,
  closedReason: z.string(),
  /** How it was judged at each review, latest first. */
  ratings: z.array(
    z.object({
      id: idSchema,
      on: dateSchema,
      likelihood: levelSchema,
      impact: levelSchema,
      score: z.int(),
      band: z.enum(riskBands),
      note: z.string(),
      by: z.string().nullable(),
    }),
  ),
});
export type Risk = z.infer<typeof riskSchema>;
