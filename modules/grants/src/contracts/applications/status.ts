// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an applicant is told about their application (ADR 0004, architecture
// rule 8). Until its decision is released, a submitted application is
// "Submitted" or "Under review", whatever its stage, scores or recorded
// decision; only release turns it into an outcome. Both functions here take
// the decision with its release state, so the rule is kept in one place.

import { moneySchema, type Money } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import type { Outcome } from '../programme/lists.ts';
import type { ApplicationStatus } from './lists.ts';

/** Each status, with the words the portal shows for it. */
export const applicantStatuses = {
  in_progress: 'In progress',
  submitted: 'Submitted',
  under_review: 'Under review',
  changes_requested: 'Changes requested',
  awarded: 'Awarded',
  closed: 'Closed',
  waitlisted: 'On the waiting list',
  not_funded: 'Not funded',
  withdrawn: 'Withdrawn',
} as const;

export type ApplicantStatus = keyof typeof applicantStatuses;

export const applicantStatusSchema = z.enum(
  Object.keys(applicantStatuses) as [ApplicantStatus, ...ApplicantStatus[]],
);

/** An application's decision as recorded. `amount` is set for an award only. */
export interface ApplicantDecision {
  readonly outcome: Outcome;
  readonly amount: Money | null;
  /** The amount first decided, where a variation has changed the award since (#1080). */
  readonly firstAmount?: Money;
  /** Whether the funder has withdrawn the offer since (#1129). */
  readonly offerWithdrawn?: boolean;
  readonly released: boolean;
  /** Whether a released award has since been closed out (migration 0215). */
  readonly closed?: boolean;
  /** What the funder wrote for the applicant (migration 0530); empty when nothing. */
  readonly feedback?: string;
  /** When that last changed after the release (migration 0587). */
  readonly feedbackChangedAt?: string | undefined;
}

export interface ApplicantStatusInput {
  readonly status: ApplicationStatus;
  /** Whether a submitted application is still in its round's first stage. */
  readonly inFirstStage: boolean;
  /** Released or not; null when none is recorded. */
  readonly decision: ApplicantDecision | null;
  /** Whether staff have sent it back for changes not yet sent (migration 0300). */
  readonly inRevision?: boolean;
}

const released: Record<Outcome, ApplicantStatus> = {
  accepted: 'awarded',
  waitlisted: 'waitlisted',
  declined: 'not_funded',
};

export function applicantStatus({
  status,
  inFirstStage,
  decision,
  inRevision = false,
}: ApplicantStatusInput): ApplicantStatus {
  if (status === 'draft') return 'in_progress';
  if (status === 'withdrawn') return 'withdrawn';
  if (inRevision) return 'changes_requested';
  if (decision?.released === true) {
    return decision.outcome === 'accepted' && decision.closed === true
      ? 'closed'
      : released[decision.outcome];
  }
  return inFirstStage ? 'submitted' : 'under_review';
}

/** What the funder wrote for the applicant (ADR 0115); left out when nothing was. */
const feedback = {
  feedback: z.string().optional(),
  /** When it was last written, changed or taken away since the release; left out when it was not. */
  feedbackChangedAt: z.iso.datetime().optional(),
} as const;

/**
 * A released decision as the applicant sees it: the outcome, the amount of an award, and any
 * feedback. The reasons staff gave are never among them.
 */
export const applicantOutcomeSchema = z.discriminatedUnion('result', [
  z.object({
    result: z.literal('accepted'),
    /** What the award is now worth, any variation counted. */
    amount: moneySchema,
    /** What was first awarded, where that has changed since. */
    firstAmount: moneySchema.optional(),
    /** Whether the funder has withdrawn the offer since. */
    offerWithdrawn: z.boolean().optional(),
    ...feedback,
  }),
  z.object({ result: z.literal('waitlisted'), ...feedback }),
  z.object({ result: z.literal('declined'), ...feedback }),
]);

export type ApplicantOutcome = z.infer<typeof applicantOutcomeSchema>;

/** Null until the decision is released. */
export function applicantOutcome(decision: ApplicantDecision | null): ApplicantOutcome | null {
  if (decision?.released !== true) return null;
  const { feedbackChangedAt } = decision;
  const said = {
    ...(decision.feedback ? { feedback: decision.feedback } : {}),
    ...(feedbackChangedAt === undefined ? {} : { feedbackChangedAt }),
  };
  if (decision.outcome !== 'accepted') return { result: decision.outcome, ...said };
  if (decision.amount === null) throw new Error('An award needs its amount.');
  return {
    result: 'accepted',
    amount: decision.amount,
    ...(decision.firstAmount === undefined ? {} : { firstAmount: decision.firstAmount }),
    ...(decision.offerWithdrawn === true ? { offerWithdrawn: true } : {}),
    ...said,
  };
}
