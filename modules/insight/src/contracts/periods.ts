// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Periods of time as a report names them: `2026-03`, `2026-Q1`, `2026` and
// `2025-04/2026-03`. Each sorts as text in the order it happened.

import type { TimeBucket } from './definitions.ts';

const pad = (value: number, width: number) => String(value).padStart(width, '0');

/** The financial year that starts in `startYear`, as `2025-04/2026-03` for an April start. */
export function financialYear(startYear: number, startMonth: number): string {
  const endMonth = startMonth === 1 ? 12 : startMonth - 1;
  const endYear = startMonth === 1 ? startYear : startYear + 1;
  return `${pad(startYear, 4)}-${pad(startMonth, 2)}/${pad(endYear, 4)}-${pad(endMonth, 2)}`;
}

/** The period after `period`. */
function next(period: string, bucket: TimeBucket): string {
  const year = Number(period.slice(0, 4));
  if (bucket === 'financial_year') return financialYear(year + 1, Number(period.slice(5, 7)));
  if (bucket === 'year') return String(year + 1).padStart(4, '0');
  if (bucket === 'quarter') {
    const quarter = Number(period.slice(6));
    return quarter === 4
      ? `${String(year + 1).padStart(4, '0')}-Q1`
      : `${String(year).padStart(4, '0')}-Q${String(quarter + 1)}`;
  }
  const month = Number(period.slice(5));
  return month === 12
    ? `${String(year + 1).padStart(4, '0')}-01`
    : `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * Every period from the first of `periods` to the last, in order, so a figure
 * over time has a place for the months nothing happened in. At most `max`.
 */
export function periodsBetween(
  periods: readonly string[],
  bucket: TimeBucket,
  max: number,
): string[] {
  const sorted = [...periods].sort();
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first === undefined || last === undefined) return [];
  const all: string[] = [];
  for (let period = first; period <= last && all.length < max; period = next(period, bucket)) {
    all.push(period);
  }
  return all;
}

/**
 * Whether a period is over, where `month` is the organisation's own month now
 * as `YYYY-MM`. A figure for one that is not over still has time to grow.
 */
export function periodIsOver(period: string, bucket: TimeBucket, month: string): boolean {
  const year = period.slice(0, 4);
  const last =
    bucket === 'financial_year'
      ? period.slice(8)
      : bucket === 'year'
        ? `${year}-12`
        : bucket === 'quarter'
          ? `${year}-${pad(Number(period.slice(6)) * 3, 2)}`
          : period;
  return last < month;
}
