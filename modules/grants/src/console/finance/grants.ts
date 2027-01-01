// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register and one grant's page (#172): what they read, and what
// the page works out from it. A grant's page reads the same routes the
// submission's own tabs change, so the two never disagree; what needs doing
// next is worked out here, in one place the tests can reach.

import { call } from '@pixel-scientists/domain/api';
import type { TagTone } from '@pixel-scientists/ui';

import {
  getGrantYears,
  getSubmission,
  listGrants,
  signaturesToCome,
} from '../../contracts/index.ts';
import type {
  Award,
  Budget,
  GrantQuery,
  GrantStatus,
  GrantTotals,
  Payment,
  PaymentSchedule,
  Report,
  Submission,
  Terms,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { loadReports } from '../reports/loaders.ts';
import { pounds } from './drafts.ts';
import { loadAward, loadBudget, loadPayments } from './loaders.ts';
import { loadTerms, newDatesWords } from './terms.ts';

export const loadGrants = (query: GrantQuery) => call(listGrants, { query });

/** What the funder awarded and paid each year, across every grant (#281). */
export const loadGrantYears = () => call(getGrantYears, {});

/** Everything one grant's page shows, read side by side. */
export async function loadGrant(submissionId: string) {
  const params = { submissionId };
  const [submission, award, schedule, budget, { reports }, terms] = await Promise.all([
    call(getSubmission, { params }),
    loadAward(submissionId),
    loadPayments(submissionId),
    loadBudget(submissionId),
    loadReports(submissionId),
    loadTerms(submissionId),
  ]);
  return { submission, award, schedule, budget, reports, terms };
}

export interface Grant {
  readonly submission: Submission;
  readonly award: Award;
  readonly schedule: PaymentSchedule;
  readonly budget: Budget;
  readonly reports: readonly Report[];
  /** Its dates and values as first agreed, as agreed now and as they happened. */
  readonly terms: Terms;
}

export const statusTones: Record<GrantStatus, TagTone> = {
  to_release: 'info',
  agreement: 'warning',
  live: 'success',
  withdrawn: 'danger',
  closed: 'neutral',
};

/**
 * Why Awarded, Paid and Still to pay may not add up, for under the figures
 * (#1077): what was released, and what was paid back. Null where they do.
 */
export function figureNotes(
  totals: Pick<GrantTotals, 'releasedMinor' | 'repaidMinor'>,
  currency: string,
): string | null {
  const notes = [
    ...(totals.releasedMinor > 0
      ? [
          `${pounds(totals.releasedMinor, currency)} of what was awarded is not to be paid: it was released when grants closed or an offer was withdrawn.`,
        ]
      : []),
    ...(totals.repaidMinor > 0
      ? [`Paid is before ${pounds(totals.repaidMinor, currency)} that grantees paid back.`]
      : []),
  ];
  return notes.length === 0 ? null : notes.join(' ');
}

/** Where a grant stands, from what its page reads, as the register works it out. */
export function statusOf({ award }: Pick<Grant, 'award'>): GrantStatus {
  if (award.closeout !== null) return 'closed';
  if (award.offerWithdrawn) return 'withdrawn';
  if (!award.released) return 'to_release';
  if (award.agreement !== null && award.agreement.state !== 'accepted') return 'agreement';
  return 'live';
}

/** The tab of the submission page where a step is done. */
export type StepPlace = 'decision' | 'finance' | 'reports';

export interface Step {
  readonly tone: 'danger' | 'warning' | 'info' | 'success';
  readonly title: string;
  readonly detail?: string;
  readonly place: StepPlace;
  /** What the link to it says, such as "Review the report". */
  readonly action: string;
}

const DAY = 24 * 60 * 60 * 1000;

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const days = (count: number) => (count === 1 ? '1 day' : `${String(count)} days`);

/** Lower-cases a sentence's first letter, unless it starts a name or an acronym. */
const lowerFirst = (text: string) =>
  /^[A-Z][a-z]/.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;

/** Whether an instalment has been paid, by staff's record or by Payments. */
export const isPaid = (payment: Payment) => payment.paidOn !== null;

/** Whether an instalment is with Payments, which still has it to pay. */
const isBeingPaid = ({ paidOn, sent }: Payment) =>
  paidOn === null && sent !== null && sent.status !== 'cancelled';

/** Whether nothing more is sent on a grant: it is closed, or its offer was withdrawn. */
export const isOver = (award: Award) => award.closeout !== null || award.offerWithdrawn;

/**
 * The first instalment not paid yet. Once the grant is over, only one that
 * Payments still has to pay, as one the bank sent back is (#1132).
 */
export const nextPayment = ({ schedule, award }: Pick<Grant, 'schedule' | 'award'>) =>
  schedule.payments.find((p) => (isOver(award) ? isBeingPaid(p) : !isPaid(p)));

/** What is still to do about payments on a grant that is over: those Payments still has to pay. */
function leftToPay({ award, schedule }: Pick<Grant, 'award' | 'schedule'>): Step[] {
  const over = award.closeout === null ? 'the offer is withdrawn' : 'the grant is closed';
  return schedule.payments.filter(isBeingPaid).map((payment) => {
    const cameBackOn = payment.sent?.cameBackOn ?? null;
    return {
      tone: 'warning',
      title:
        cameBackOn === null
          ? 'A payment is still with Payments'
          : 'A payment came back from the bank',
      detail: `${pounds(payment.amountMinor, award.currency)} ${
        cameBackOn === null ? 'was sent to be paid' : `came back on ${formatDate(cameBackOn)}`
      }, and is still to be paid although ${over}. Pay it in Payments, or take it back if it is not owed.`,
      place: 'finance',
      action: 'See the payment',
    } satisfies Step;
  });
}

/**
 * What needs doing on a grant, most urgent first: late reports, then what
 * blocks money reaching the grantee, then reviews and the rest. `today` is
 * `YYYY-MM-DD`. A grant that is over needs nothing, but for what Payments
 * still has to pay.
 */
export function stepsFor(
  grant: Grant,
  today: string,
  /** The day a moment fell on where the organisation is; the day in UTC where it is not given. */
  dayOf: (moment: string) => string = (moment) => moment.slice(0, 10),
): Step[] {
  const { award, schedule, reports } = grant;
  if (award.awardMinor === null) return [];
  if (isOver(award)) return leftToPay(grant);
  const steps: Step[] = [];

  if (!award.released) {
    steps.push({
      tone: 'info',
      title: 'Send the decision to the applicant',
      detail: `The award of ${pounds(award.awardMinor, award.currency)} is recorded but the applicant has not been told.`,
      place: 'decision',
      action: 'Send the decision',
    });
  }

  for (const report of reports) {
    if (report.state === 'accepted') continue;
    const late = daysBetween(report.dueOn, today);
    if (report.state === 'submitted') {
      steps.push({
        tone: 'warning',
        title: `Review the progress report “${report.title}”`,
        detail: 'The grantee has sent it and it is waiting for you.',
        place: 'reports',
        action: 'Review the report',
      });
    } else if (late > 0) {
      steps.push({
        tone: 'danger',
        title: `“${report.title}” is ${days(late)} late`,
        detail: `${
          report.state === 'returned' ? 'You sent it back, and it has not come in again. ' : ''
        }It was due on ${formatDate(report.dueOn)}. ${
          report.reminders === 0
            ? 'No reminder has been sent.'
            : `${String(report.reminders)} reminder${report.reminders === 1 ? '' : 's'} sent.`
        }`,
        place: 'reports',
        action: 'Send a reminder',
      });
    }
  }

  if (award.released) {
    if (award.agreement === null) {
      steps.push({
        tone: 'info',
        title: 'Write the grant agreement',
        detail:
          'There is none on record. Once one is offered, payments wait until the grantee accepts it.',
        place: 'finance',
        action: 'Write the agreement',
      });
    } else if (award.agreement.state === 'draft') {
      steps.push({
        tone: 'warning',
        title: 'Offer the agreement to the grantee',
        detail: 'It is written but the grantee cannot see it yet.',
        place: 'finance',
        action: 'Offer the agreement',
      });
    } else if (award.agreement.state === 'offered') {
      const { offeredAt, signaturesNeeded } = award.agreement;
      const signed =
        signaturesNeeded === 1
          ? ''
          : ` ${String(signaturesNeeded - signaturesToCome(award.agreement))} of ${String(signaturesNeeded)} signatures given.`;
      steps.push({
        tone: 'info',
        title:
          signaturesNeeded === 1
            ? 'Waiting for the grantee to accept the agreement'
            : 'Waiting for the grantee to sign the agreement',
        ...(offeredAt !== null && {
          detail: `Offered ${days(daysBetween(dayOf(offeredAt), today))} ago.${signed}`,
        }),
        place: 'finance',
        action: 'See the agreement',
      });
    }
  }

  for (const variation of award.variations) {
    if (variation.dates !== null) {
      if (variation.status !== 'waiting' && variation.status !== 'approved') continue;
      const waiting = variation.status === 'waiting';
      steps.push({
        tone: 'warning',
        title: waiting ? 'New dates are waiting for approval' : 'Apply the approved dates',
        detail: waiting
          ? `The grant ${newDatesWords(variation.dates)}: ${variation.reason}`
          : `The grant ${newDatesWords(variation.dates)}, once they are applied.`,
        place: 'finance',
        action: waiting ? 'Decide on the new dates' : 'Apply the new dates',
      });
    } else if (variation.status === 'waiting') {
      steps.push({
        tone: 'warning',
        title: 'A variation is waiting for approval',
        detail: `From ${pounds(variation.awardBeforeMinor, award.currency)} to ${pounds(variation.awardAfterMinor, award.currency)}: ${variation.reason}`,
        place: 'finance',
        action: 'Decide on the variation',
      });
    } else if (variation.status === 'approved') {
      steps.push({
        tone: 'warning',
        title: 'Apply the approved variation',
        detail: `The award becomes ${pounds(variation.awardAfterMinor, award.currency)} once it is applied.`,
        place: 'finance',
        action: 'Apply the variation',
      });
    }
  }

  const next = nextPayment(grant);
  if (next !== undefined && next.sent === null) {
    const until = daysBetween(today, next.dueOn);
    const when =
      until < 0
        ? `was due ${days(-until)} ago`
        : until === 0
          ? 'is due today'
          : `is due in ${days(until)}`;
    if (next.held === 'conditions') {
      const open = award.conditions.filter((condition) => condition.state === 'open').length;
      steps.push({
        tone: until <= 14 ? 'warning' : 'info',
        title: `Check the conditions on the next payment`,
        detail: `${pounds(next.amountMinor, award.currency)} ${when}, and ${String(open)} condition${open === 1 ? ' is' : 's are'} not met yet.`,
        place: 'finance',
        action: 'Check the conditions',
      });
    } else if (next.held === null && until <= 14 && next.basis === 'contingent') {
      steps.push({
        tone: 'warning',
        title: 'Check whether the next payment can go',
        detail: `${pounds(next.amountMinor, award.currency)} ${when}. It depends on this: ${lowerFirst(next.condition).replace(/[.]?$/, '.')}`,
        place: 'finance',
        action: schedule.paymentsOn ? 'Send the payment' : 'Record the payment',
      });
    } else if (next.held === null && until <= 14) {
      steps.push({
        tone: until < 0 ? 'danger' : 'warning',
        title: schedule.paymentsOn
          ? `Send the next payment to Payments`
          : `Record the next payment when it is made`,
        detail: `${pounds(next.amountMinor, award.currency)} ${when}.`,
        place: 'finance',
        action: schedule.paymentsOn ? 'Send the payment' : 'Record the payment',
      });
    }
  }

  // An award with money to pay and no payment set out has not been paid in full: it has not been started.
  const unplanned = schedule.payments.length === 0 && award.stillToPayMinor > 0;
  if (award.released && unplanned) {
    steps.push({
      tone: 'info',
      title: 'Set out the payments',
      detail: `${pounds(award.stillToPayMinor, award.currency)} is still to pay and no payment is scheduled.`,
      place: 'finance',
      action: 'Add a payment',
    });
  }

  const endedOn = grant.terms.dates.endsOn.agreed;
  const canClose = award.closeBlockers.length === 0 && next === undefined && !unplanned;
  if (award.released && !canClose && endedOn !== null && endedOn < today) {
    steps.push({
      tone: 'warning',
      title: 'The grant is past its end date',
      detail: `It was to end on ${formatDate(endedOn)}. Finish what is left and close it, or agree new dates.`,
      place: 'finance',
      action: 'See what is left',
    });
  }

  if (award.released && canClose) {
    steps.push({
      tone: 'success',
      title: 'Ready to close',
      detail:
        award.stillToPayMinor > 0
          ? `Every scheduled payment is made and every report accepted. ${pounds(award.stillToPayMinor, award.currency)} of the award was never scheduled.`
          : 'Every payment is made and every report accepted.',
      place: 'finance',
      action: 'Close the grant',
    });
  }

  const order = { danger: 0, warning: 1, info: 2, success: 3 } as const;
  return steps
    .map((step, index) => ({ step, index }))
    .sort((a, b) => order[a.step.tone] - order[b.step.tone] || a.index - b.index)
    .map(({ step }) => step);
}

/** A payment's state in words, as the grant's schedule shows it. */
export function paymentWords(
  payment: Payment,
  today: string,
): { text: string; tone: TagTone; on?: string } {
  if (payment.paidOn !== null)
    return { text: 'Paid', tone: 'success', on: formatDate(payment.paidOn) };
  if (payment.sent !== null) {
    if (payment.sent.status === 'cancelled')
      return { text: 'Cancelled in Payments', tone: 'danger' };
    // The bank sent it back, and Payments pays it again (#285).
    if (payment.sent.cameBackOn !== null) {
      return {
        text: 'Came back, paying again',
        tone: 'warning',
        on: formatDate(payment.sent.cameBackOn),
      };
    }
    return { text: 'With Payments', tone: 'info' };
  }
  if (payment.held === 'withdrawn') return { text: 'Offer withdrawn', tone: 'neutral' };
  if (payment.held === 'release') return { text: 'Waits for the release', tone: 'neutral' };
  if (payment.held === 'agreement') return { text: 'Waits for the agreement', tone: 'neutral' };
  if (payment.held === 'conditions') return { text: 'Waits for conditions', tone: 'neutral' };
  return payment.dueOn < today
    ? { text: 'Late', tone: 'danger' }
    : { text: 'Scheduled', tone: 'neutral' };
}

/** A report's state in words, with lateness. */
export function reportWords(report: Report, today: string): { text: string; tone: TagTone } {
  if (report.state === 'accepted') return { text: 'Accepted', tone: 'success' };
  if (report.state === 'submitted') return { text: 'To review', tone: 'warning' };
  const late = daysBetween(report.dueOn, today);
  if (late > 0) return { text: `${days(late)} late`, tone: 'danger' };
  return report.state === 'returned'
    ? { text: 'Sent back', tone: 'warning' }
    : { text: 'Not due yet', tone: 'neutral' };
}

/** Budget lines added up by category, in the order categories first appear. */
export function budgetByCategory(budget: Budget) {
  const categories = new Map<
    string,
    { committedMinor: number; spentMinor: number; reported: boolean }
  >();
  for (const line of budget.lines) {
    const entry = categories.get(line.category) ?? {
      committedMinor: 0,
      spentMinor: 0,
      reported: false,
    };
    entry.committedMinor += line.contractedMinor ?? line.plannedMinor;
    entry.spentMinor += line.actualMinor ?? 0;
    entry.reported ||= line.actualMinor !== null;
    categories.set(line.category, entry);
  }
  return [...categories].map(([category, entry]) => ({ category, ...entry }));
}
