// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where money owed stands on a day, from the dates agreed and what has come
// in (ADR 0073). What comes in covers the oldest date first. Dates are
// `YYYY-MM-DD` and compare as text in the same order as days.

import type { OwedAge, OwedDue, OwedState } from './owed.ts';

/** Days ahead that a date counts as due soon. */
export const DUE_SOON_DAYS = 30;

const DAY = 24 * 60 * 60 * 1000;
const at = (date: string): number => Date.parse(`${date}T00:00:00Z`);

/** Whole days from one date to another: negative when `to` is earlier. */
export const daysFrom = (from: string, to: string): number => Math.round((at(to) - at(from)) / DAY);

/** The date `days` after `date`. */
export const addDays = (date: string, days: number): string =>
  new Date(at(date) + days * DAY).toISOString().slice(0, 10);

export interface CoveredDue extends OwedDue {
  readonly coveredMinor: number;
}

/** Each date, soonest first, with how much of it what has come in covers. */
export function coverDates(dues: readonly OwedDue[], receivedMinor: number): CoveredDue[] {
  let left = receivedMinor;
  return dues
    .toSorted((a, b) => (a.dueOn < b.dueOn ? -1 : 1))
    .map((due) => {
      const coveredMinor = Math.min(left, due.amountMinor);
      left -= coveredMinor;
      return { ...due, coveredMinor };
    });
}

export interface OwedFacts {
  readonly amountMinor: number;
  readonly status: 'open' | 'cancelled' | 'written_off';
  readonly dues: readonly OwedDue[];
  readonly receivedMinor: number;
}

export interface OwedPosition {
  readonly state: OwedState;
  readonly receivedMinor: number;
  readonly leftMinor: number;
  readonly lateMinor: number;
  readonly lateSince: string | null;
  readonly nextDueOn: string | null;
  readonly nextDueMinor: number;
}

const uncovered = (due: CoveredDue): number => due.amountMinor - due.coveredMinor;

/** Money is late from the day after it was due. */
export function owedPosition(facts: OwedFacts, today: string): OwedPosition {
  const { receivedMinor } = facts;
  if (facts.status !== 'open') {
    return {
      state: facts.status,
      receivedMinor,
      leftMinor: 0,
      lateMinor: 0,
      lateSince: null,
      nextDueOn: null,
      nextDueMinor: 0,
    };
  }
  const leftMinor = facts.amountMinor - receivedMinor;
  const waiting = coverDates(facts.dues, receivedMinor).filter((due) => uncovered(due) > 0);
  const late = waiting.filter((due) => due.dueOn < today);
  const next = waiting.find((due) => due.dueOn >= today);
  const state: OwedState =
    leftMinor <= 0
      ? 'settled'
      : late.length > 0
        ? 'late'
        : next !== undefined && daysFrom(today, next.dueOn) <= DUE_SOON_DAYS
          ? 'due_soon'
          : 'open';
  return {
    state,
    receivedMinor,
    leftMinor,
    lateMinor: late.reduce((sum, due) => sum + uncovered(due), 0),
    lateSince: late[0]?.dueOn ?? null,
    nextDueOn: next?.dueOn ?? null,
    nextDueMinor: next === undefined ? 0 : uncovered(next),
  };
}

/** What is due from today until `DUE_SOON_DAYS` ahead and has not come in, whatever else is late. */
export const dueSoonMinor = (facts: OwedFacts, today: string): number =>
  facts.status === 'open'
    ? coverDates(facts.dues, facts.receivedMinor)
        .filter(({ dueOn }) => dueOn >= today && daysFrom(today, dueOn) <= DUE_SOON_DAYS)
        .reduce((sum, due) => sum + uncovered(due), 0)
    : 0;

/** Whether late money may be chased again: never chased, or long enough ago. */
export function readyToChase(
  position: Pick<OwedPosition, 'state'>,
  lastChasedOn: string | null,
  chaseDays: number,
  today: string,
): boolean {
  if (position.state !== 'late') return false;
  return lastChasedOn === null || daysFrom(lastChasedOn, today) >= chaseDays;
}

/** What is left on each date, by how long it has been late. */
export function agesOf(
  facts: OwedFacts,
  today: string,
): { readonly age: OwedAge; readonly leftMinor: number }[] {
  if (facts.status !== 'open') return [];
  return coverDates(facts.dues, facts.receivedMinor)
    .filter((due) => uncovered(due) > 0)
    .map((due) => {
      const days = daysFrom(due.dueOn, today);
      const age: OwedAge =
        days <= 0
          ? 'not_due'
          : days <= 30
            ? 'to_30'
            : days <= 60
              ? 'to_60'
              : days <= 90
                ? 'to_90'
                : 'over_90';
      return { age, leftMinor: uncovered(due) };
    });
}

/**
 * Even dates for an amount: `count` of them from `first`, `everyMonths`
 * apart, on the same day of the month, or its last day where it has no such
 * day. The odd pennies go on the first dates, so they always add up.
 */
export function evenDates(
  amountMinor: number,
  count: number,
  first: string,
  everyMonths = 1,
): OwedDue[] {
  const [year = 2000, month = 1, dayOfMonth = 1] = first.split('-').map(Number);
  const share = Math.floor(amountMinor / count);
  const odd = amountMinor - share * count;
  return Array.from({ length: count }, (_, index) => {
    const after = month + index * everyMonths;
    const lastDay = new Date(Date.UTC(year, after, 0)).getUTCDate();
    const on = new Date(Date.UTC(year, after - 1, Math.min(dayOfMonth, lastDay)));
    return { dueOn: on.toISOString().slice(0, 10), amountMinor: share + (index < odd ? 1 : 0) };
  });
}
