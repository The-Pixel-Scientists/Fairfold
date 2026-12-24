// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The arithmetic of a membership: how long a term runs, what a part year
// costs, when the next one starts, and where someone stands today. None of
// it reads or writes a row, and none of it changes a membership: a person
// accepts, lapses and records who left.

import { addDays, addMonths } from '@pixel-scientists/domain/platform';

import type { MemberStatus, Standing } from '../contracts/index.ts';

/** The rules a term is worked out by. */
export interface TermRules {
  readonly year_kind: string;
  /** The month everyone's year starts in, 1 to 12. */
  readonly year_month: number;
  readonly part_year: boolean;
}

export interface Span {
  readonly startsOn: string;
  /** The last day, or null for life. */
  readonly endsOn: string | null;
}

/** The first of the organisation's year after `day`. */
function nextYearStart(day: string, month: number): string {
  const start = `${day.slice(0, 4)}-${String(month).padStart(2, '0')}-01`;
  return start > day ? start : addMonths(start, 12);
}

/**
 * The term a grade gives from `startsOn`. Where everyone renews on one date,
 * a term of whole years ends the day before it; any other length runs from
 * its own start.
 */
export function termFrom(startsOn: string, months: number | null, rules: TermRules): Span {
  if (months === null) return { startsOn, endsOn: null };
  const next =
    rules.year_kind === 'fixed' && months % 12 === 0
      ? addMonths(nextYearStart(startsOn, rules.year_month), months - 12)
      : addMonths(startsOn, months);
  return { startsOn, endsOn: addDays(next, -1) };
}

/** Whole months from the start of one day to the end of another, counting a part as one. */
function monthsIn({ startsOn, endsOn }: { startsOn: string; endsOn: string }): number {
  const after = addDays(endsOn, 1);
  const [fromYear = 0, fromMonth = 0] = startsOn.split('-').map(Number);
  const [toYear = 0, toMonth = 0] = after.split('-').map(Number);
  const whole = (toYear - fromYear) * 12 + (toMonth - fromMonth);
  return addMonths(startsOn, whole) < after ? whole + 1 : whole;
}

/** What a term costs: the grade's price, or its share for the months left where the organisation charges by them. */
export function priceOf(
  grade: { readonly priceMinor: number; readonly months: number | null },
  span: Span,
  rules: TermRules,
): number {
  if (!rules.part_year || grade.months === null || span.endsOn === null) return grade.priceMinor;
  const months = Math.min(monthsIn({ startsOn: span.startsOn, endsOn: span.endsOn }), grade.months);
  return Math.round((grade.priceMinor * months) / grade.months);
}

/** The last day of someone's latest term, with whether they have had one. */
export interface Latest {
  readonly had: boolean;
  /** Null for life. */
  readonly endsOn: string | null;
}

/** Where someone stands today. */
export function standingOf(
  status: MemberStatus,
  latest: Latest,
  today: string,
  graceDays: number,
): Standing {
  if (status !== 'member') return status;
  if (!latest.had) return 'unpaid';
  if (latest.endsOn === null || latest.endsOn >= today) return 'current';
  return addDays(latest.endsOn, graceDays) >= today ? 'late' : 'over';
}

/** The standings that give someone what members get. */
export const inGoodStanding = (standing: Standing): boolean =>
  standing === 'current' || standing === 'late';

/** The day a next term starts: straight after the last while there is still grace, and today after that. */
export function nextStart(latest: Latest, today: string, graceDays: number): string {
  if (!latest.had || latest.endsOn === null) return today;
  return addDays(latest.endsOn, graceDays) >= today ? addDays(latest.endsOn, 1) : today;
}

/**
 * What a member is asked for a next term: the grade's price where it follows
 * straight on from the last, and its share from any other day.
 */
export function nextPrice(
  grade: { readonly priceMinor: number; readonly months: number | null },
  span: Span,
  latest: Latest,
  rules: TermRules,
): number {
  const follows =
    latest.had && latest.endsOn !== null && span.startsOn === addDays(latest.endsOn, 1);
  return follows ? grade.priceMinor : priceOf(grade, span, rules);
}

/** A member's next term if it is asked for today, and what it costs. */
export function nextTermOf(
  grade: { readonly priceMinor: number; readonly months: number | null },
  latest: Latest,
  today: string,
  rules: TermRules & { readonly grace_days: number },
): { readonly span: Span; readonly priceMinor: number } {
  const span = termFrom(nextStart(latest, today, rules.grace_days), grade.months, rules);
  return { span, priceMinor: nextPrice(grade, span, latest, rules) };
}

/** Whether a term is close enough to its end to renew. */
export const canRenewNow = (latest: Latest, today: string, renewDays: number): boolean =>
  !latest.had || (latest.endsOn !== null && addDays(latest.endsOn, -renewDays) <= today);

/** The development year a day falls in: twelve months from the first of the organisation's month. */
export function developmentYear(day: string, month: number): { startsOn: string; endsOn: string } {
  const next = nextYearStart(day, month);
  return { startsOn: addMonths(next, -12), endsOn: addDays(next, -1) };
}

/** The development year that starts in a calendar year. */
export function developmentYearFrom(
  year: number,
  month: number,
): { startsOn: string; endsOn: string } {
  const startsOn = `${String(year)}-${String(month).padStart(2, '0')}-01`;
  return { startsOn, endsOn: addDays(addMonths(startsOn, 12), -1) };
}

/** The calendar year a development year starts in, which names it in an address. */
export const yearOf = (startsOn: string): number => Number(startsOn.slice(0, 4));
