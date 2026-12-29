// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A risk register on applications and grants (#198, migration 0280). Staff
// who can read submissions read the risks on one and the register across
// all of them; staff who triage applications record and review risks.
//
// - A risk has a kind, a title, what could happen and an owner. The kinds
//   are the funder's own: the shipped ones are named through its wording
//   (`risk_category.<key>`), and the table takes any such key.
// - Each review scores likelihood and impact from one to five and says
//   whether the risk is open, managed or closed. The latest review is where
//   the risk stands; every earlier one is kept as its history.
// - Changes are audited with ids, keys, scores and dates only, never the
//   words of a title, description or mitigation.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { enteredDay } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** The kinds of risk every funder starts with, and the words shipped for each. */
export const defaultRiskCategories = {
  delivery: 'Delivery',
  financial: 'Financial',
  fraud: 'Fraud',
  safeguarding: 'Safeguarding',
  reputation: 'Reputation',
  compliance: 'Legal and compliance',
} as const;

export type RiskCategory = keyof typeof defaultRiskCategories;

export const riskCategorySchema = z.enum(
  Object.keys(defaultRiskCategories) as [RiskCategory, ...RiskCategory[]],
);

/** A kind as stored: a wording key segment, so a funder's own kinds need no migration. */
export const riskCategoryKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const riskStatuses = { open: 'Open', managed: 'Managed', closed: 'Closed' } as const;

export type RiskStatus = keyof typeof riskStatuses;

export const riskStatusSchema = z.enum(['open', 'managed', 'closed']);

const score = z.number().int().min(1).max(5);

/** Likelihood and impact, each from 1 (rare, minor) to 5 (almost certain, severe). */
export const riskScales = {
  likelihood: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  impact: ['Minor', 'Moderate', 'Significant', 'Major', 'Severe'],
} as const;

/** How serious a risk is, from its likelihood times its impact. */
export type RiskBand = 'low' | 'medium' | 'high' | 'severe';

export const riskBands = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  severe: 'Severe',
} as const satisfies Record<RiskBand, string>;

/** The band for a rating from 1 to 25. */
export function riskBand(rating: number): RiskBand {
  if (rating >= 15) return 'severe';
  if (rating >= 10) return 'high';
  if (rating >= 5) return 'medium';
  return 'low';
}

const day = z.iso.date();

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const riskReviewSchema = z.object({
  id: idSchema,
  likelihood: score,
  impact: score,
  rating: z.number().int().min(1).max(25),
  status: riskStatusSchema,
  mitigation: z.string(),
  reviewOn: day.nullable(),
  reviewedBy: member,
  reviewedAt: z.iso.datetime(),
});

export type RiskReview = z.infer<typeof riskReviewSchema>;

export const riskSchema = z.object({
  id: idSchema,
  category: riskCategoryKeySchema,
  title: z.string(),
  description: z.string(),
  owner: member.nullable(),
  createdAt: z.iso.datetime(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: z.iso.datetime(),
  /** Where the risk stands: its latest review. */
  current: riskReviewSchema,
  /** Every review, newest first, the current one included. */
  history: z.array(riskReviewSchema),
});

export type Risk = z.infer<typeof riskSchema>;

export const riskListSchema = z.object({
  /** Open risks first, highest rated first; then managed; then closed. */
  risks: z.array(riskSchema),
});

export type RiskList = z.infer<typeof riskListSchema>;

const title = z.string().trim().min(1).max(200);
const words = z.string().trim().max(4000);

export const riskReviewInputSchema = z.strictObject({
  likelihood: score,
  impact: score,
  status: riskStatusSchema,
  mitigation: words.default(''),
  reviewOn: enteredDay().nullable().default(null),
});

export type RiskReviewInput = z.input<typeof riskReviewInputSchema>;

export const riskInputSchema = z.strictObject({
  category: riskCategorySchema,
  title,
  description: words.default(''),
  ownerId: idSchema.nullable().default(null),
  review: riskReviewInputSchema,
});

export type RiskInput = z.input<typeof riskInputSchema>;

export const riskDetailsInputSchema = z.strictObject({
  category: riskCategorySchema,
  title,
  description: words.default(''),
  ownerId: idSchema.nullable().default(null),
});

export type RiskDetailsInput = z.input<typeof riskDetailsInputSchema>;

/** One risk in the register across every application and grant. */
export const riskRowSchema = z.object({
  id: idSchema,
  category: riskCategoryKeySchema,
  title: z.string(),
  owner: member.nullable(),
  likelihood: score,
  impact: score,
  rating: z.number().int().min(1).max(25),
  status: riskStatusSchema,
  reviewOn: day.nullable(),
  reviewedAt: z.iso.datetime(),
  /** The rating at the review before this one, or null where there is only one. */
  previousRating: z.number().int().min(1).max(25).nullable(),
  submission: z.object({
    id: idSchema,
    organisation: z.object({ id: idSchema, name: z.string() }),
    programme: z.object({ id: idSchema, title: z.string() }),
    round: z.object({ id: idSchema, title: z.string() }),
    awarded: z.boolean(),
  }),
});

export type RiskRow = z.infer<typeof riskRowSchema>;

export const riskRegisterSchema = z.object({
  risks: z.array(riskRowSchema),
  totals: z.object({
    open: z.number().int(),
    managed: z.number().int(),
    closed: z.number().int(),
    /** Open risks rated high or severe. */
    serious: z.number().int(),
    /** Open or managed risks whose review date has passed. */
    overdue: z.number().int(),
  }),
});

export type RiskRegister = z.infer<typeof riskRegisterSchema>;

export const riskRegisterQuerySchema = z.strictObject({
  organisation: idSchema.optional(),
  status: z.enum(['open', 'managed', 'closed', 'live', 'all']).default('live'),
});

export type RiskRegisterQuery = z.input<typeof riskRegisterQuerySchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.applications.triage' } as const;

const submission = z.strictObject({ submissionId: idSchema });
const oneRisk = z.strictObject({ submissionId: idSchema, riskId: idSchema });

export const listRisks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/risks',
  summary: 'List the risks on an application or grant, each with its review history',
  params: submission,
  responses: { 200: riskListSchema },
});

export const addRisk = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/risks',
  summary: 'Record a risk on an application or grant, with its first review',
  params: submission,
  body: riskInputSchema,
  responses: { 200: riskListSchema },
});

export const changeRisk = defineRoute({
  ...change,
  method: 'PUT',
  path: '/console/submissions/:submissionId/risks/:riskId',
  summary: "Change a risk's kind, title, description or owner",
  params: oneRisk,
  refusesStale: true,
  body: riskDetailsInputSchema,
  responses: { 200: riskListSchema },
});

export const reviewRisk = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/risks/:riskId/reviews',
  summary: 'Review a risk: score it again, say how it is managed, or close it',
  params: oneRisk,
  body: riskReviewInputSchema,
  responses: { 200: riskListSchema },
});

export const getRiskRegister = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/risks',
  summary: 'List the risks across every application and grant, highest rated first',
  query: riskRegisterQuerySchema,
  responses: { 200: riskRegisterSchema },
});

export const riskRoutes = {
  listRisks,
  addRisk,
  changeRisk,
  reviewRisk,
  getRiskRegister,
} as const;

/** What is wrong with a risk change, in the words of docs/CONTENT-STYLE.md. */
export const riskMessages = {
  ownerCannotView:
    'That member cannot view submissions, so they cannot own a risk. Choose someone who can.',
  closed: 'That risk is closed. Review it to open it again before changing it.',
} as const;
