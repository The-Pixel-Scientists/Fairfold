// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Amounts, dates and codes in the words the screens use.

import {
  dateFormatOf,
  formatMoney,
  formatNumber,
  isCurrency,
  minorDigitsOf,
} from '@pixel-scientists/domain/platform';

import type { TagTone } from '@pixel-scientists/ui';

import type {
  AccountsFileStatus,
  AccountsLinkStatus,
  ChaseStatus,
  LedgerStatus,
  OwedState,
  PaymentRequest,
  RecordStatus,
  ReleaseProblem,
  WriteOffStatus,
} from '../contracts/index.ts';
import type { RunRejection } from './loaders.ts';

/**
 * A name in a table cell. Cells do not wrap, so a long name pushed the figures
 * beside it out of view. This lets the name wrap, and breaks a word that is too
 * long for its column. In a narrow table the name wraps sooner, so the next
 * column shows without scrolling the table sideways.
 */
export const nameCell = 'block max-w-56 min-w-40 whitespace-normal wrap-break-word @3xl:max-w-80';

/** £2,500.00, or the amount in its own currency where it is not pounds (#144). */
export const pounds = (amountMinor: number, currency: string): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** An amount for a spreadsheet: a plain number in its currency's units, such as 2500.00. */
export const plainAmount = (amountMinor: number, currency: string): string => {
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

const monthFormat = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortMonth = dateFormatOf({ month: 'short', timeZone: 'UTC' });

/** `2027-04` as "April 2027". */
export const monthName = (month: string): string =>
  monthFormat.format(new Date(`${month}-01T00:00Z`));

/** "Apr", and "Jan 27" where the year turns. */
export const monthTick = (month: string): string => {
  const name = shortMonth.format(new Date(`${month}-01T00:00Z`));
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name;
};

/** "1 record", "1,204 records". */
export const count = (n: number, one: string, other = `${one}s`): string =>
  `${formatNumber(n)} ${n === 1 ? one : other}`;

export const owedTones = {
  late: 'danger',
  due_soon: 'warning',
  open: 'info',
  settled: 'success',
  written_off: 'neutral',
  cancelled: 'neutral',
} as const satisfies Record<OwedState, TagTone>;

export const writeOffTones = {
  requested: 'warning',
  applied: 'neutral',
  rejected: 'neutral',
  withdrawn: 'neutral',
} as const satisfies Record<WriteOffStatus, TagTone>;

export const chaseTones = {
  noted: 'neutral',
  waiting: 'info',
  sent: 'success',
  skipped: 'warning',
  failed: 'danger',
} as const satisfies Record<ChaseStatus, TagTone>;

export const linkTones = {
  new: 'info',
  working: 'success',
  stopped: 'danger',
  ended: 'neutral',
} as const satisfies Record<AccountsLinkStatus, TagTone>;

export const recordTones = {
  waiting: 'info',
  sent: 'success',
  failed: 'danger',
  left_out: 'neutral',
} as const satisfies Record<RecordStatus, TagTone>;

export const fileTones = {
  made: 'warning',
  imported: 'success',
  taken_back: 'neutral',
} as const satisfies Record<AccountsFileStatus, TagTone>;

export const ledgerTones = {
  draft: 'neutral',
  awaiting_approval: 'warning',
  approved: 'info',
  paid: 'success',
  reconciled: 'success',
  voided: 'warning',
  missing: 'warning',
} as const satisfies Record<LedgerStatus, TagTone>;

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

const sourceKinds: Record<string, string> = {
  award_payment: 'Grant award',
  contract_payment: 'Supplier contract',
};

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

/** Whether a waiting payment has bank details it can go to, in the words the lists use. */
export const readiness = {
  ready: 'Ready to pay',
  same: 'Same details it came back from',
  none: 'None in use',
} as const;

/** The details the bank sent a payment back from may still be the ones in use (#285). */
export const readinessOf = ({
  payable,
  paysAgain,
}: Pick<PaymentRequest, 'payable' | 'paysAgain'>): keyof typeof readiness =>
  !payable ? 'none' : paysAgain?.sameDetails === true ? 'same' : 'ready';
