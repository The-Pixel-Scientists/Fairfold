// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the decision routes accept. An award's amount is more than nothing
// and no more than MAX_AMOUNT_MINOR here; the server also keeps it within
// the round's award range. Only a submitted application's unreleased
// decision is recorded or changed.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { idList } from '../assessment/inputs.ts';
import { amountSchema } from '../programme/inputs.ts';
import { programmeMessages, says } from '../programme/messages.ts';
import { feedbackSchema, reasonsGivenSchema } from './reasons.ts';

/** The most decisions one request records or releases by choice. */
export const MAX_DECISIONS = 200;

/** The applicant's feedback, kept as it is where it is left out. */
const feedback = { feedback: feedbackSchema.optional() } as const;

/** Why there is no award (ADR 0115), kept as they are where they are left out. */
const reasons = { reasons: reasonsGivenSchema.optional() } as const;

const accepted = z.strictObject({
  outcome: z.literal('accepted'),
  amount: amountSchema,
  ...feedback,
});
const waitlisted = z.strictObject({ outcome: z.literal('waitlisted'), ...reasons, ...feedback });
const declined = z.strictObject({ outcome: z.literal('declined'), ...reasons, ...feedback });

/** An outcome, with the amount for an award, and the reasons for any other. */
export const decisionInputSchema = z.discriminatedUnion('outcome', [
  accepted,
  waitlisted,
  declined,
]);

export type DecisionInput = z.infer<typeof decisionInputSchema>;

/** Said by someone who read that there was no decision: one recorded since is not replaced. */
const first = { first: z.literal(true).optional() } as const;

/** One submission's decision. */
export const oneDecisionInputSchema = z.discriminatedUnion('outcome', [
  accepted.extend(first),
  waitlisted.extend(first),
  declined.extend(first),
]);

export type OneDecisionInput = z.infer<typeof oneDecisionInputSchema>;

/**
 * When the decision was last changed as the person read it, which is its
 * `updatedAt`, or null where there was none. One changed since is refused.
 * Left out, nothing is compared.
 */
const readAt = z.iso.datetime().nullable().optional();

/** Decisions for up to 200 of a round's submissions, each once, all or none. */
export const bulkDecisionInputSchema = z.strictObject({
  decisions: z
    .array(z.strictObject({ submissionId: idSchema, decision: decisionInputSchema, readAt }))
    .min(1)
    .max(MAX_DECISIONS)
    .refine(
      (items) => new Set(items.map((item) => item.submissionId)).size === items.length,
      says(programmeMessages.listedOnce),
    ),
});

export type BulkDecisionInput = z.infer<typeof bulkDecisionInputSchema>;

/** Far more decisions than one round has. */
const MAX_READ = 20_000;

/**
 * When each of them was last changed as the person read it, which is its
 * `updatedAt`, in any order. A release is final, so it is refused unless these
 * are the times of exactly what it would release. Left out, nothing is compared.
 */
const allReadAt = { readAt: z.array(z.iso.datetime()).max(MAX_READ).optional() } as const;

/**
 * Which of a round's recorded, unreleased decisions to release: every one,
 * or those of the submissions listed, all or none. Saying `all` is
 * required, so a missing list never releases everything.
 */
export const releaseInputSchema = z.discriminatedUnion('release', [
  z.strictObject({ release: z.literal('all'), ...allReadAt }),
  z.strictObject({
    release: z.literal('chosen'),
    submissionIds: idList(MAX_DECISIONS),
    ...allReadAt,
  }),
]);

export type ReleaseInput = z.infer<typeof releaseInputSchema>;

/** The board's decision an award names (#334), or null to name none. */
export const boardDecisionLinkSchema = z.strictObject({ boardDecisionId: idSchema.nullable() });

export type BoardDecisionLink = z.infer<typeof boardDecisionLinkSchema>;
