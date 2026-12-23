// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Financial years, by the calendar year each starts in, for a year that
// starts in the month given, 1 to 12.

const pad = (value: number) => String(value).padStart(2, '0');

/** The calendar year the financial year holding `day` starts in. */
export function yearOf(day: string, start: number): number {
  const year = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= start ? year : year - 1;
}

/** "2026" for a year that starts in January; "2025/26" for one that starts later in 2025. */
export const yearName = (year: number, start: number): string =>
  start === 1 ? String(year) : `${String(year)}/${pad((year + 1) % 100)}`;
