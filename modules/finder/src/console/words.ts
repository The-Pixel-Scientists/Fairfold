// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, amounts and choices in the words the screens use.

import { countCharacters, countWords } from '@pixel-scientists/domain/forms';
import {
  currencyOf,
  formatMoney,
  isCurrency,
  minorDigitsOf,
} from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  Bid,
  BidGap,
  BidSummary,
  ChoiceList,
  FitAnswer,
  FitDecision,
  FundSummary,
  Limit,
  Payer,
  SignOffState,
  StageKind,
  TodoKind,
} from '../contracts/index.ts';

const days = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01`, or a time on that day, as "1 April 2026". */
export const formatDay = (date: string): string =>
  days.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));

const known = (currency: string) => (isCurrency(currency) ? currency : 'GBP');

export const money = (amountMinor: number, currency: string): string =>
  formatMoney({ amountMinor, currency: known(currency) });

/** "£1.2m", for a tile or a bar with no room for every digit. */
export const shortMoney = (amountMinor: number, currency: string): string =>
  new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: known(currency),
    notation: 'compact',
    maximumSignificantDigits: 3,
  })
    .format(amountMinor / 10 ** minorDigitsOf(currencyOf(known(currency))))
    .replace(/K$/, 'k');

export const number = (value: number): string => value.toLocaleString('en-GB');

export const count = (value: number, one: string, other = `${one}s`): string =>
  `${number(value)} ${value === 1 ? one : other}`;

/** "In 5 days", "Today" or "3 days late". */
export function daysLeftWords(daysLeft: number): string {
  if (daysLeft === 0) return 'Today';
  return daysLeft > 0 ? `In ${count(daysLeft, 'day')}` : `${count(-daysLeft, 'day')} late`;
}

export const percent = (share: number | null): string =>
  share === null ? 'None yet' : `${String(share)}%`;

export const kindWords = {
  preparing: 'Being prepared',
  sent: 'With the funder',
  won: 'Won',
  lost: 'Not successful',
  dropped: 'Not sent, or withdrawn',
} as const satisfies Record<StageKind, string>;

export const kindTones = {
  preparing: 'neutral',
  sent: 'info',
  won: 'success',
  lost: 'neutral',
  dropped: 'neutral',
} as const satisfies Record<StageKind, TagTone>;

export const todoWords = {
  sign_off: 'Sign off, or turn back',
  bid_late: 'The deadline has passed',
  report_late: 'A report is late',
  bid_due: 'Finish and send',
  report_due: 'A report is due',
  answer_overdue: 'The funder said it would answer by now',
  fund_closing: 'You decided to bid, and nobody has started',
  answer_review: 'Read this kept answer again',
} as const satisfies Record<TodoKind, string>;

export const fundStateWords = {
  all_year: 'Open all year',
  open: 'Open',
  closing: 'Closing soon',
  later: 'Not open yet',
  closed: 'Closed',
} as const satisfies Record<FundSummary['state'], string>;

export const fundStateTones = {
  all_year: 'success',
  open: 'success',
  closing: 'warning',
  later: 'info',
  closed: 'neutral',
} as const satisfies Record<FundSummary['state'], TagTone>;

export const decisionWords = {
  bid: 'Bid for it',
  wait: 'Wait',
  leave: 'Leave it',
} as const satisfies Record<FitDecision, string>;

export const fitAnswerWords = {
  yes: 'Yes',
  partly: 'Partly',
  no: 'No',
  unsure: 'We do not know',
} as const satisfies Record<FitAnswer, string>;

export const weightWords = ['A little', 'Some', 'A lot'] as const;

export const payerWords = {
  funder: 'This funder',
  us: 'Us',
  others: 'Somebody else',
} as const satisfies Record<Payer, string>;

export const signOffWords = {
  not_needed: 'Nobody has to sign this one off',
  needed: 'Not signed off yet',
  waiting: 'Waiting to be signed off',
  signed_off: 'Signed off as it stands',
  changed: 'Changed since it was signed off',
  turned_back: 'Turned back',
} as const satisfies Record<SignOffState, string>;

export const signOffTones = {
  not_needed: 'neutral',
  needed: 'warning',
  waiting: 'info',
  signed_off: 'success',
  changed: 'warning',
  turned_back: 'danger',
} as const satisfies Record<SignOffState, TagTone>;

export const gapWords = {
  no_amount: 'Say how much it asks for.',
  questions_not_ready: 'Mark every answer ready.',
  answer_too_long: 'Shorten the answers that are over the limit.',
  budget_differs: 'Make what this funder pays in the budget match what the bid asks for.',
  sign_off: 'Have it signed off as it stands.',
} as const satisfies Record<BidGap, string>;

export const listWords = {
  answer_topic: { title: 'Topics for kept answers', one: 'topic' },
  result_reason: { title: 'Why a bid went the way it did', one: 'reason' },
  budget_heading: { title: 'Budget headings', one: 'heading' },
} as const satisfies Record<ChoiceList, { title: string; one: string }>;

/** What a fund gives, such as "£1,000 to £50,000", or nothing where nobody has said. */
export function range({
  smallestMinor,
  largestMinor,
  currency,
}: Pick<FundSummary, 'smallestMinor' | 'largestMinor' | 'currency'>): string | null {
  if (smallestMinor !== null && largestMinor !== null) {
    return smallestMinor === largestMinor
      ? money(largestMinor, currency)
      : `${money(smallestMinor, currency)} to ${money(largestMinor, currency)}`;
  }
  if (largestMinor !== null) return `Up to ${money(largestMinor, currency)}`;
  return smallestMinor === null ? null : `From ${money(smallestMinor, currency)}`;
}

/** How long an answer is, the way the server counts it. */
export function lengthOf(answer: string, kind: NonNullable<Limit>['kind']): number {
  const text = answer.trim();
  return kind === 'words' ? countWords(text) : countCharacters(text);
}

/** The date that matters most to an open bid: its deadline, or when the funder will say. */
export function nextDate(bid: BidSummary | Bid): { words: string; on: string } | null {
  if (bid.stage.kind === 'preparing') {
    return bid.deadlineOn === null ? null : { words: 'Due', on: bid.deadlineOn };
  }
  if (bid.stage.kind === 'sent') {
    return bid.expectedOn === null ? null : { words: 'Answer expected', on: bid.expectedOn };
  }
  return bid.decidedOn === null ? null : { words: 'Decided', on: bid.decidedOn };
}

/** A financial year without its century, as five full ones do not fit under a chart on a phone. */
export const shortYear = (name: string): string => name.replace(/^20(\d\d\/\d\d)$/, '$1');
