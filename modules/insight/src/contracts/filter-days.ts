// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Days a report's filter can name instead of a fixed date, so "due before
// today" or "in the last 12 months" stays true every time the report runs.
// A filter holds one as `day:today`. The server works out the day when the
// report runs, on the organisation's own calendar.

import { addDays, addMonths } from '@pixel-scientists/domain/platform';

export const filterDays = [
  'today',
  'in_30_days',
  'in_90_days',
  '30_days_ago',
  '3_months_ago',
  '6_months_ago',
  '12_months_ago',
  '12_months_ago_month_start',
  'financial_year_start',
] as const;

export type FilterDay = (typeof filterDays)[number];

const PREFIX = 'day:';

/** What a filter holds for a day worked out when the report runs. */
export const filterDayValue = (day: FilterDay): string => `${PREFIX}${day}`;

/** Whether a filter's value is written as a day to work out, known or not. */
export const isFilterDayValue = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(PREFIX);

/** The day a filter's value names, or null where it is not one of the list. */
export function filterDayOf(value: unknown): FilterDay | null {
  if (!isFilterDayValue(value)) return null;
  return filterDays.find((day) => filterDayValue(day) === value) ?? null;
}

/** The date a named day falls on, where `today` is the organisation's own date. */
export function dateOfFilterDay(day: FilterDay, today: string, yearStartMonth: number): string {
  switch (day) {
    case 'today':
      return today;
    case 'in_30_days':
      return addDays(today, 30);
    case 'in_90_days':
      return addDays(today, 90);
    case '30_days_ago':
      return addDays(today, -30);
    case '3_months_ago':
      return addMonths(today, -3);
    case '6_months_ago':
      return addMonths(today, -6);
    case '12_months_ago':
      return addMonths(today, -12);
    // For a chart by month: its first column is a whole month, not the end of one.
    case '12_months_ago_month_start':
      return `${addMonths(today, -12).slice(0, 7)}-01`;
    case 'financial_year_start': {
      const [year = 0, month = 1] = today.split('-').map(Number);
      const start = month >= yearStartMonth ? year : year - 1;
      return `${String(start).padStart(4, '0')}-${String(yearStartMonth).padStart(2, '0')}-01`;
    }
  }
}
