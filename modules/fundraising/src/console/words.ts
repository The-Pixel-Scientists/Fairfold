// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Amounts, dates and states in the words the screens use.

import {
  dateFormatOf,
  formatDay,
  formatMoney,
  formatNumber,
  isCurrency,
  LANGUAGE,
  type FormatCountry,
} from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  AidStanding,
  AskOutcome,
  ClaimStatus,
  DepositState,
  DueDate,
  LegacyOutcome,
  LetterStatus,
  PaymentSourceStatus,
  PaymentStatus,
  PromiseRow,
  PromiseState,
  Sum,
  SupporterName,
} from '../contracts/index.ts';
import { promiseName } from '../contracts/index.ts';

/** £2,500, in the record's own currency. */
export const money = (amountMinor: number, currency: string, formats?: FormatCountry): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' }, formats);

/** "£2,500 and €40", or null for nothing. */
export const sums = (all: readonly Sum[], formats?: FormatCountry): string | null =>
  all.length === 0
    ? null
    : new Intl.ListFormat(LANGUAGE).format(
        all.map(({ amountMinor, currency }) => money(amountMinor, currency, formats)),
      );

/** `2027-02-26` as "26 February 2027", wherever the browser is. */
export const formatDate = (date: string, formats?: FormatCountry): string =>
  formatDay(date, undefined, formats);

const monthFormat = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortMonth = dateFormatOf({ month: 'short', timeZone: 'UTC' });

export const monthName = (month: string): string =>
  monthFormat.format(new Date(`${month}-01T00:00Z`));

/** "Apr", and "Jan 27" where the year turns. */
export const monthTick = (month: string): string => {
  const name = shortMonth.format(new Date(`${month}-01T00:00Z`));
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name;
};

/** Today on the browser's calendar, `2027-02-26`. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "1 gift", "1,204 gifts". */
export const count = (n: number, one: string, other = `${one}s`): string =>
  `${formatNumber(n)} ${n === 1 ? one : other}`;

/** From one day to another, where either may not be known. */
export function span(from: string | null, to: string | null): string {
  if (from !== null && to !== null) return `${formatDate(from)} to ${formatDate(to)}`;
  if (from !== null) return `From ${formatDate(from)}`;
  return to === null ? 'No dates set' : `Until ${formatDate(to)}`;
}

/** A member of staff as a list shows them, who may have left. */
export const personName = (person: { readonly name: string | null } | null): string =>
  person === null ? 'Nobody yet' : (person.name ?? 'Someone who has left');

/** `12.5%` of a target as "13%". Null without a target. */
export const percentOf = (amountMinor: number, targetMinor: number | null): string | null =>
  targetMinor === null || targetMinor === 0
    ? null
    : `${String(Math.round((amountMinor / targetMinor) * 100))}%`;

/** What someone still promises, in a word or two. */
export function promisedWords(promises: readonly PromiseRow[]): string {
  const live = promises.filter(({ state }) => state === 'on_track' || state === 'missed');
  const [first] = live;
  if (first === undefined) return 'Nothing';
  return live.length === 1 ? promiseName(first) : count(live.length, 'promise');
}

/** How this year's figure sits beside last year's, in words. Null with nothing to compare. */
export function against(now: number, before: number): string | null {
  if (before === 0) return null;
  const change = Math.round(((now - before) / before) * 100);
  if (change === 0) return 'About the same as this time last year';
  return `${String(Math.abs(change))}% ${change > 0 ? 'more' : 'less'} than this time last year`;
}

/** HMRC's tax year, by the calendar year it starts in: "2026 to 2027". */
export const taxYearName = (taxYear: number): string =>
  `${String(taxYear)} to ${String(taxYear + 1)}`;

export const aidTones = {
  claimed: 'success',
  drafted: 'info',
  small: 'success',
  ready: 'success',
  undeclared: 'warning',
  unconfirmed: 'warning',
  benefit: 'danger',
  late: 'danger',
  barred: 'neutral',
  none: 'neutral',
} as const satisfies Record<AidStanding, TagTone>;

export const promiseTones = {
  missed: 'danger',
  on_track: 'success',
  finished: 'neutral',
  stopped: 'neutral',
} as const satisfies Record<PromiseState, TagTone>;

export const dueTones = {
  paid: 'success',
  part: 'warning',
  missed: 'danger',
  coming: 'info',
} as const satisfies Record<DueDate['state'], TagTone>;

export const dueLabels: Readonly<Record<DueDate['state'], string>> = {
  paid: 'In',
  part: 'Part of it in',
  missed: 'Missed',
  coming: 'To come',
};

export const askTones = {
  open: 'info',
  won: 'success',
  lost: 'neutral',
} as const satisfies Record<AskOutcome, TagTone>;

export const legacyTones = {
  open: 'info',
  paid: 'success',
  lost: 'neutral',
} as const satisfies Record<LegacyOutcome, TagTone>;

export const claimTones = {
  draft: 'warning',
  sent: 'info',
  settled: 'success',
} as const satisfies Record<ClaimStatus, TagTone>;

export const letterTones = {
  waiting: 'info',
  sent: 'success',
  skipped: 'warning',
  failed: 'danger',
  printed: 'success',
  noted: 'success',
} as const satisfies Record<LetterStatus, TagTone>;

export const paymentTones = {
  waiting: 'warning',
  recorded: 'success',
  left_out: 'neutral',
  none: 'neutral',
} as const satisfies Record<PaymentStatus, TagTone>;

export const depositTones = {
  coming: 'info',
  open: 'warning',
  matched: 'success',
  failed: 'danger',
} as const satisfies Record<DepositState, TagTone>;

export const serviceTones = {
  new: 'info',
  working: 'success',
  stopped: 'danger',
  ended: 'neutral',
} as const satisfies Record<PaymentSourceStatus, TagTone>;

/** Whether a gift has a donor who can still be thanked, asked and linked to. */
export const isOnRecord = (supporter: SupporterName | null): supporter is SupporterName =>
  supporter !== null && supporter.name !== '';

/** A supporter's name, or what to say for one who was erased: the server answers with no name. */
export const supporterWords = (supporter: Pick<SupporterName, 'name'>): string =>
  supporter.name === '' ? 'someone no longer on record' : supporter.name;
