// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A decision as the dialogs build it: an outcome, for an award the amount as
// the field holds it, for any other the reasons, and the applicant's
// feedback. The server checks the same rules again; this
// says what is wrong before anything is sent.

import { formatMoney, moneySchema } from '@pixel-scientists/domain/platform';
import type { Money } from '@pixel-scientists/domain/platform';

import {
  decisionReasonMessages,
  MAX_FEEDBACK,
  MAX_REASONS,
  outcomeIds,
} from '../../contracts/index.ts';
import type { Decision, DecisionInput, DecisionReason, Outcome } from '../../contracts/index.ts';

export interface Draft {
  outcome: Outcome | '';
  /** What CurrencyInput holds: an amount in pence, the text typed when it is not one, or null. */
  amount: unknown;
  /** The keys of the reasons chosen. They wait here while the outcome is an award, and are not sent. */
  reasons: readonly string[];
  feedback: string;
}

export interface Problems {
  outcome?: string;
  amount?: string;
  reasons?: string;
  feedback?: string;
}

export interface AwardRange {
  awardMinimum: Money;
  awardMaximum: Money;
}

export const draftOf = (decision: Decision | null): Draft => ({
  outcome: decision?.outcome ?? '',
  amount: decision?.amount ?? null,
  reasons: decision?.reasons ?? [],
  feedback: decision?.feedback ?? '',
});

/** The reasons to choose from: those in use, and any this decision already gives. */
export const reasonsOffered = (
  all: readonly DecisionReason[],
  given: readonly string[],
): readonly DecisionReason[] => all.filter(({ key, used }) => used || given.includes(key));

const sameReasons = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key) => b.includes(key));

/** "pounds" for GBP, the code for any other currency (#144). */
export const unitWords = (currency: string): string => (currency === 'GBP' ? 'pounds' : currency);

/** "Between £5,000 and £25,000, in pounds." */
export const rangeHint = ({ awardMinimum, awardMaximum }: AwardRange): string =>
  `Between ${formatMoney(awardMinimum)} and ${formatMoney(awardMaximum)}, in ${unitWords(awardMinimum.currency)}.`;

/** The same words the server uses, so a refusal and a check read alike. */
const outOfRange = ({ awardMinimum, awardMaximum }: AwardRange) =>
  `Enter an amount between ${formatMoney(awardMinimum)} and ${formatMoney(awardMaximum)}.`;

/**
 * The decision to send, or what is wrong with the draft. Reasons and feedback
 * are sent only where they differ from the decision already recorded, `before`:
 * the server keeps what is left out. Feedback is sent with a new outcome too,
 * since the server clears what was written for the old one.
 */
export function checkDraft(
  { outcome, amount, reasons, feedback }: Draft,
  range: AwardRange,
  before: Decision | null,
): { input: DecisionInput } | { problems: Problems } {
  if (outcome === '') return { problems: { outcome: 'Choose an outcome.' } };
  const wrong: Problems = {
    ...(outcome !== 'accepted' && reasons.length > MAX_REASONS
      ? { reasons: decisionReasonMessages.chosen }
      : {}),
    ...(feedback.trim().length > MAX_FEEDBACK
      ? { feedback: decisionReasonMessages.feedbackTooLong }
      : {}),
  };
  const kept = feedback.trim() === (before?.feedback ?? '');
  const said = kept && (feedback === '' || outcome === before?.outcome) ? {} : { feedback };
  if (outcome !== 'accepted') {
    if (Object.keys(wrong).length > 0) return { problems: wrong };
    const why = sameReasons(reasons, before?.reasons ?? []) ? {} : { reasons: [...reasons] };
    return { input: { outcome, ...why, ...said } };
  }
  if (amount === null || amount === '') {
    return {
      problems: {
        ...wrong,
        amount: `Enter the amount to award, in ${unitWords(range.awardMinimum.currency)}.`,
      },
    };
  }
  const money = moneySchema.safeParse(amount);
  if (!money.success || money.data.currency !== range.awardMinimum.currency) {
    return {
      problems: {
        ...wrong,
        amount: `Enter the amount in ${unitWords(range.awardMinimum.currency)}, such as 12,500.`,
      },
    };
  }
  const { amountMinor } = money.data;
  if (
    amountMinor < range.awardMinimum.amountMinor ||
    amountMinor > range.awardMaximum.amountMinor
  ) {
    return { problems: { ...wrong, amount: outOfRange(range) } };
  }
  if (Object.keys(wrong).length > 0) return { problems: wrong };
  return { input: { outcome, amount: money.data, ...said } };
}

export const isOutcome = (value: string): value is Outcome =>
  (outcomeIds as readonly string[]).includes(value);
