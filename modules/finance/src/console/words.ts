// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Amounts, dates and codes in the words the screens use.

import {
  dateFormatOf,
  formatMoney,
  isCurrency,
  minorDigitsOf,
} from '@pixel-scientists/domain/platform';

import type { PaymentRequest, ReleaseProblem } from '../contracts/index.ts';
import type { RunRejection } from './loaders.ts';

/** £2,500.00, or the amount in its own currency where it is not pounds (#144). */
export const pounds = (amountMinor: number, currency: string = 'GBP'): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** An amount for a spreadsheet: a plain number in its currency's units, such as 2500.00. */
export const plainAmount = (amountMinor: number, currency: string = 'GBP'): string => {
  const digits = isCurrency(currency) ? minorDigitsOf(currency) : 2;
  return (amountMinor / 10 ** digits).toFixed(digits);
};

const dateFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A date with no time, `2027-02-26`, as "26 February 2027" wherever the browser is. */
export const formatDate = (date: string): string => dateFormat.format(new Date(`${date}T00:00Z`));

/** Today on the browser's calendar, `2027-02-26`. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "1 payment", "3 payments". */
export const paymentsCount = (count: number): string =>
  `${String(count)} ${count === 1 ? 'payment' : 'payments'}`;

/** `1234` as "ending 1234", for an account number never shown whole. */
export const ending = (last4: string | null): string =>
  last4 === null ? 'Deleted' : `Ending ${last4}`;

const sourceKinds: Record<string, string> = { award_payment: 'Grant award' };

/** What a payment is for, from the tool that asked for it: "Grant award", or the kind in words. */
export function sourceWords({ kind }: Pick<PaymentRequest['source'], 'kind'>): string {
  const known = sourceKinds[kind];
  if (known !== undefined) return known;
  const words = kind.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const runRejections = {
  incorrect_details: 'The details are incorrect',
  missing_evidence: 'Evidence is missing',
  outside_policy: 'It is outside our policy',
  duplicate: 'It duplicates another run',
  other: 'Another reason',
} as const satisfies Record<RunRejection, string>;

/** Why a run cannot be released yet, and what to do about it. */
export const releaseProblemWords = {
  approval_needed: 'This run is waiting for approval.',
  empty: 'This run holds no payments.',
  bank_details_changed:
    'A payee’s bank details have changed since this run was made. Cancel the run and make it again.',
  approver_entered_details:
    'Someone who approved this run also entered bank details it pays. Cancel the run, make it again and ask someone else to approve it.',
  approvers_not_independent:
    'Everyone who approved this run also approved bank details it pays. Cancel the run, make it again and ask someone who did not approve those details.',
} as const satisfies Record<ReleaseProblem, string>;
