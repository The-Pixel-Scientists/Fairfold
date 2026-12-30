// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A date or time column grouped by its month, quarter, year or financial
// year, so a report can show a figure over time. A time is counted on the
// funder's own calendar, in its time zone, never UTC's (#239), and a
// financial year starts in the funder's own month (#330). Each period is
// written so that it sorts as text in the order it happened: `2026-03`,
// `2026-Q1`, `2026` and `2025-04/2026-03`.

import { wallClock } from '@pixel-scientists/domain/platform';
import { financialYear, type TimeBucket } from '../contracts/index.ts';

type Value = string | number | boolean | null;

const DAY = /^(\d{4})-(\d{2})-\d{2}$/;

/** The year and month of a date (`2026-03-31`) or of a time in `timeZone`. */
function yearMonth(value: string, timeZone: string): [number, number] | null {
  const day = DAY.exec(value);
  if (day !== null) return [Number(day[1]), Number(day[2])];
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const [year, month] = wallClock(at, timeZone).split('-');
  return [Number(year), Number(month)];
}

/** The day a date, or a time in `timeZone`, falls on: `2026-03-31`. Null where it holds neither. */
export function dayOf(value: Value, timeZone: string): string | null {
  if (typeof value !== 'string') return null;
  if (DAY.test(value)) return value;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : wallClock(at, timeZone).slice(0, 10);
}

/**
 * The period of time `value` falls in, or null where it holds no date. A financial year starts on
 * the first of `yearStartMonth` (1 to 12), January where none is given.
 */
export function bucketOf(
  value: Value,
  bucket: TimeBucket,
  timeZone: string,
  yearStartMonth = 1,
): string | null {
  if (typeof value !== 'string') return null;
  const found = yearMonth(value, timeZone);
  if (found === null) return null;
  const [year, month] = found;
  const y = String(year).padStart(4, '0');
  if (bucket === 'financial_year') {
    return financialYear(month >= yearStartMonth ? year : year - 1, yearStartMonth);
  }
  if (bucket === 'year') return y;
  if (bucket === 'quarter') return `${y}-Q${String(Math.ceil(month / 3))}`;
  return `${y}-${String(month).padStart(2, '0')}`;
}
