// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a round's decisions add up to, for the page's figures and the release
// summary. Going over the budget is shown, never refused (S08-04).

import { formatMoney, formatNumber } from '@pixel-scientists/domain/platform';

import type {
  DecisionList,
  DecisionRow,
  EmailDelivery,
  Outcome,
  ReasonFigures,
} from '../../contracts/index.ts';

export interface Tally extends Record<Outcome, number> {
  /** Submissions with no decision recorded. */
  undecided: number;
  /** Recorded decisions the applicant has not been told about. */
  unreleased: number;
  released: number;
}

export function tally(rows: readonly DecisionRow[]): Tally {
  const counts: Tally = {
    accepted: 0,
    waitlisted: 0,
    declined: 0,
    undecided: 0,
    unreleased: 0,
    released: 0,
  };
  for (const { decision } of rows) {
    if (decision === null) {
      counts.undecided += 1;
    } else {
      counts[decision.outcome] += 1;
      counts[decision.releasedAt === null ? 'unreleased' : 'released'] += 1;
    }
  }
  return counts;
}

/** What the reasons on a round's decisions add up to, most given first, as the server counts them. */
export function reasonTally({ submissions, reasons = [] }: DecisionList): ReasonFigures {
  const without = submissions.flatMap(({ decision }) =>
    decision === null || decision.outcome === 'accepted' ? [] : [decision],
  );
  const giving = (key: string, outcome: Outcome) =>
    without.filter((one) => one.outcome === outcome && one.reasons?.includes(key)).length;
  return {
    decided: without.length,
    withoutReason: without.filter((one) => (one.reasons?.length ?? 0) === 0).length,
    withFeedback: without.filter(({ feedback }) => Boolean(feedback)).length,
    reasons: reasons
      .map(({ key, label }) => ({
        key,
        label,
        declined: giving(key, 'declined'),
        waitlisted: giving(key, 'waitlisted'),
      }))
      .filter(({ declined, waitlisted }) => declined + waitlisted > 0)
      .sort((a, b) => b.declined + b.waitlisted - (a.declined + a.waitlisted)),
  };
}

/** How far over the budget the awards are, in pence; zero or less when they are within it. */
export const overBudget = ({ awarded, round }: DecisionList): number =>
  awarded.amountMinor - round.budget.amountMinor;

/** "£187,500 of £250,000, £62,500 left" or "£260,000 of £250,000, £10,000 over budget". */
export function budgetWords(list: DecisionList): string {
  const over = overBudget(list);
  const gap = formatMoney({ amountMinor: Math.abs(over), currency: list.round.budget.currency });
  const sums = `${formatMoney(list.awarded)} of ${formatMoney(list.round.budget)}`;
  return over > 0 ? `${sums}, ${gap} over budget` : `${sums}, ${gap} left`;
}

/** "1 decision", "5 decisions". */
export const countOf = (count: number, one: string, other = `${one}s`): string =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

/** The score as it stood when the decision was recorded, where reviews have come in since. */
export const whenDecidedWords = ({
  meanScore,
  reviews,
}: NonNullable<DecisionRow['whenDecided']>): string =>
  meanScore === null
    ? 'No reviews when it was decided'
    : `${formatNumber(meanScore, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} from ${countOf(reviews, 'review')} when it was decided`;

/** How many of the reviews behind a score were given before the applicant changed their answers. */
export const beforeChangeWords = (before: number, reviews: number): string =>
  before === reviews
    ? `Answers changed since ${reviews === 1 ? 'this review' : 'these reviews'}`
    : `Answers changed since ${countOf(before, 'review')}`;

/** "2 reasons, with feedback", or nothing where neither is recorded. */
export function saidWords(decision: DecisionRow['decision']): string {
  const reasons = decision?.reasons?.length ?? 0;
  const parts = [
    ...(reasons > 0 ? [countOf(reasons, 'reason')] : []),
    ...(decision?.feedback ? ['with feedback'] : []),
  ].join(', ');
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}

/** What a send did: "5 emails sent. 2 waiting to send. 1 could not be sent." */
export function deliveryWords({ sent, failed, pending }: EmailDelivery): string {
  // A release queues its emails and they go moments later, so "0 sent" would read as a fault.
  if (sent === 0 && failed === 0 && pending > 0) {
    return `${countOf(pending, 'email')} on ${pending === 1 ? 'its' : 'their'} way.`;
  }
  return [
    `${countOf(sent, 'email')} sent.`,
    `${String(pending)} waiting to send.`,
    ...(failed > 0 ? [`${String(failed)} could not be sent.`] : []),
  ].join(' ');
}

/** How long a queued email is given before a page calls it unsent. They usually go within seconds. */
export const ON_THE_WAY_MS = 5 * 60_000;

/**
 * How many released decisions have an email that was queued moments ago and
 * has not failed: on its way, which is not the same as not sent.
 */
export const onTheWay = (rows: readonly DecisionRow[], now: number): number =>
  rows.filter(
    ({ email, decision }) =>
      email === 'pending' &&
      decision !== null &&
      decision.releasedAt !== null &&
      now - Date.parse(decision.releasedAt) < ON_THE_WAY_MS,
  ).length;

/**
 * Unreleased awards not yet ready under the delegated authority (#334): the
 * release page holds them back, and the API would refuse them.
 */
export const heldBack = (rows: readonly DecisionRow[]): readonly DecisionRow[] =>
  rows.filter(
    (row) =>
      row.decision !== null &&
      row.decision.releasedAt === null &&
      row.authority !== null &&
      !row.authority.ready,
  );

/** What they asked for and what their budget comes to, saying so where the two differ; nothing where they gave neither. */
export function askedWords({ amountAsked, budget }: DecisionRow): string {
  if (!amountAsked) return '';
  if (budget === null) return `They asked for ${formatMoney(amountAsked)}.`;
  if (budget === undefined || budget.amountMinor === amountAsked.amountMinor) {
    return `Their budget comes to ${formatMoney(amountAsked)}.`;
  }
  return `They asked for ${formatMoney(amountAsked)}, but their budget comes to ${formatMoney(budget)}.`;
}
