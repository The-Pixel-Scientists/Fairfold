// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The dates money owed is due on, as they are typed: a draft holds whatever
// is in the boxes, so a half-typed date is kept until it is finished.

import { evenDates, financeMessages, MAX_OWED_DATES } from '../contracts/index.ts';
import type { OwedDue } from '../contracts/index.ts';
import { minorOf, refuse } from './owed-parts.tsx';

export interface DraftDue {
  key: string;
  dueOn: string | null;
  /** What CurrencyInput gave. Not asked for while there is one date, which is for all of it. */
  amount: unknown;
}

let made = 0;
export const draftDue = (dueOn: string | null = null, amount: unknown = null): DraftDue => {
  made += 1;
  return { key: `due-${String(made)}`, dueOn, amount };
};

export const intervals = {
  month: { label: 'Every month', months: 1 },
  quarter: { label: 'Every 3 months', months: 3 },
  half: { label: 'Every 6 months', months: 6 },
  year: { label: 'Every year', months: 12 },
} as const;

export type Interval = keyof typeof intervals;

/** Equal instalments from a first date. What does not divide goes on the first ones, a penny each. */
export function instalments(
  total: number,
  currency: string,
  { times, first, every }: { times: number; first: string; every: Interval },
): DraftDue[] {
  return evenDates(total, times, first, intervals[every].months).map(({ dueOn, amountMinor }) =>
    draftDue(dueOn, { amountMinor, currency }),
  );
}

export const canSplit = (times: number): boolean =>
  Number.isInteger(times) && times >= 2 && times <= MAX_OWED_DATES;

/** The dates to send, or a refusal beside the first box that is not filled in. */
export const duesOf = (dates: readonly DraftDue[], total: number): OwedDue[] =>
  dates.map((due, at) => ({
    dueOn: due.dueOn ?? '',
    amountMinor:
      dates.length === 1
        ? total
        : (minorOf(due.amount) ??
          refuse(`dates.${String(at)}.amountMinor`, financeMessages.owedDueAmount)),
  }));

/** The names of the boxes, for the messages beside them. */
export const dueFields = (dates: readonly DraftDue[]): string[] => [
  'dates',
  ...dates.flatMap((_, at) => [`dates.${String(at)}.dueOn`, `dates.${String(at)}.amountMinor`]),
];
