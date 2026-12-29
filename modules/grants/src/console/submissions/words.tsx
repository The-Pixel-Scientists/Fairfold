// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a submission's state is put in words and tags, so the list, the detail
// page and the tests say the same thing. Colour only backs the words up.

import { Tag } from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { fieldsOf } from '@pixel-scientists/domain/forms';
import { dateFormatOf, formatNumber } from '@pixel-scientists/domain/platform';

import { eligibilityOutcomes, outcomes, submissionStatuses } from '../../contracts/index.ts';
import type {
  EligibilityOutcome,
  Outcome,
  Submission,
  SubmissionSummary,
} from '../../contracts/index.ts';
import { useOutcomeWord } from '../wording.ts';

const dayFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** "1 submission", "5 submissions". */
export const countOf = (count: number) =>
  `${formatNumber(count)} ${count === 1 ? 'submission' : 'submissions'}`;

/** "21 January 2027", in the browser's time zone. */
export function formatDay(iso: string): string {
  return dayFormat.format(new Date(iso));
}

const statusTones = { submitted: 'info', withdrawn: 'neutral' } as const;
const eligibilityTones = { eligible: 'success', stopped: 'danger' } as const;

const outcomeTones = { accepted: 'success', waitlisted: 'warning', declined: 'neutral' } as const;

/**
 * Where a submission stands: submitted or withdrawn, and once a decision has
 * been sent to the applicant, its outcome in the funder's own words (#245).
 */
export function StatusTag({
  status,
  decision,
}: {
  status: SubmissionSummary['status'];
  decision?: SubmissionSummary['decision'];
}) {
  const outcomeWord = useOutcomeWord();
  if (status === 'submitted' && decision?.released === true) {
    return <Tag tone={outcomeTones[decision.outcome]}>{outcomeWord(decision.outcome)}</Tag>;
  }
  return <Tag tone={statusTones[status]}>{submissionStatuses[status]}</Tag>;
}

/** What to say of a submission whose form asks no eligibility question: there is nothing to check. */
export const NO_ELIGIBILITY_QUESTIONS = 'No eligibility questions in this round';

/**
 * Whether the form a submission was made on asks any eligibility question.
 * A check is only ever recorded against those questions, so without one a
 * submission never has a check and nobody can make one.
 */
export const asksEligibility = (definition: Submission['form']['definition']): boolean =>
  fieldsOf(definition).some((field) => 'eligibility' in field && field.eligibility !== undefined);

export function EligibilityTag({
  outcome,
  asked = true,
}: {
  outcome: EligibilityOutcome | null;
  /** Whether the form asks any eligibility question. Only the submission's own page knows. */
  asked?: boolean;
}) {
  const tone: TagTone = outcome === null ? 'neutral' : eligibilityTones[outcome];
  const unchecked = asked ? 'Not checked' : NO_ELIGIBILITY_QUESTIONS;
  return <Tag tone={tone}>{outcome === null ? unchecked : eligibilityOutcomes[outcome]}</Tag>;
}

const shippedOutcome = (outcome: Outcome) => outcomes[outcome];

/**
 * What needs doing next, from what staff can see of a submission. A decision
 * outranks eligibility: once one is recorded the next step is to send it, and
 * once sent there is nothing left in this list. `outcomeWord` is the funder's
 * own word for each outcome (useOutcomeWord()).
 */
export function nextStep(
  {
    status,
    eligibility,
    decision,
    withApplicant,
    reviewersWanted,
    eligibilityAsked,
  }: Pick<SubmissionSummary, 'status' | 'eligibility'> &
    Partial<Pick<SubmissionSummary, 'decision' | 'withApplicant'>> & {
      /** Its stage holds reviews and nobody is assigned yet. Only the submission's own page knows. */
      readonly reviewersWanted?: boolean;
      /**
       * False where its form asks no eligibility question, so there is nothing to
       * check and the step after eligibility is the next one. Only the
       * submission's own page knows; left out, the form is taken to ask some.
       */
      readonly eligibilityAsked?: boolean;
    },
  outcomeWord: (outcome: Outcome) => string = shippedOutcome,
): string {
  if (status === 'withdrawn') return 'Nothing: the applicant withdrew it';
  if (withApplicant === true) return 'Wait for the applicant to send their changes';
  if (decision !== undefined && decision !== null) {
    const word = outcomeWord(decision.outcome);
    return decision.released
      ? `Decision sent: ${word}`
      : `Send the decision (${word}) to the applicant`;
  }
  if (eligibility === null && eligibilityAsked !== false) return 'Check eligibility';
  if (eligibility === 'stopped') return 'Check why it is not eligible';
  return reviewersWanted === true ? 'Assign reviewers' : 'Ready to move on';
}
