// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Days, months and financial years, all as text (`YYYY-MM-DD`), so no time
// zone touches one.

import { z } from 'zod';

import { dateSchema } from './schemas.ts';

export interface FinancialYear {
  readonly startsOn: string;
  readonly endsOn: string;
}

export const yearSchema = z.object({ startsOn: dateSchema, endsOn: dateSchema });

const text = (date: Date): string => date.toISOString().slice(0, 10);

function yearFrom(year: number, startMonth: number): FinancialYear {
  return {
    startsOn: text(new Date(Date.UTC(year, startMonth - 1, 1))),
    // The day before the same month a year later.
    endsOn: text(new Date(Date.UTC(year + 1, startMonth - 1, 0))),
  };
}

/** The financial year a day falls in, for one that starts on the first of `startMonth`. */
export function financialYearOf(day: string, startMonth: number): FinancialYear {
  const [year = 0, month = 1] = day.split('-').map(Number);
  return yearFrom(month >= startMonth ? year : year - 1, startMonth);
}

/** The year `count` years before one of these. */
export const yearsBefore = ({ startsOn }: FinancialYear, count = 1): FinancialYear =>
  yearFrom(Number(startsOn.slice(0, 4)) - count, Number(startsOn.slice(5, 7)));

export function daysAfter(on: string, days: number): string {
  const date = new Date(`${on}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return text(date);
}

/** `months` after `on`: the same day of the month, or the last one where that month is shorter. */
export function monthsAfter(on: string, months: number): string {
  const [year = 0, month = 1, day = 1] = on.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return text(new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))));
}

/** Each month from the first to the last, `YYYY-MM`, with none left out. */
export function monthsBetween(first: string, last: string): string[] {
  const months: string[] = [];
  const end = last.slice(0, 7);
  for (let on = `${first.slice(0, 7)}-01`; on.slice(0, 7) <= end; on = monthsAfter(on, 1)) {
    months.push(on.slice(0, 7));
  }
  return months;
}
