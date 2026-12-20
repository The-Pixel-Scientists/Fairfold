// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A date or time column grouped by its month, quarter or year, so a report
// can show a figure over time. A time is counted on the funder's own
// calendar, in its time zone, never UTC's (#239). Each period is written so
// that it sorts as text in the order it happened: `2026-03`, `2026-Q1` and
// `2026`.

import type { TimeBucket } from '../contracts/index.ts';

type Value = string | number | boolean | null;

const DAY = /^(\d{4})-(\d{2})-\d{2}$/;

/** The year and month of a date (`2026-03-31`) or of a time in `timeZone`. */
function yearMonth(value: string, timeZone: string): [number, number] | null {
  const day = DAY.exec(value);
  if (day !== null) return [Number(day[1]), Number(day[2])];
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return [part('year'), part('month')];
}

/** The period of time `value` falls in, or null where it holds no date. */
export function bucketOf(value: Value, bucket: TimeBucket, timeZone: string): string | null {
  if (typeof value !== 'string') return null;
  const found = yearMonth(value, timeZone);
  if (found === null) return null;
  const [year, month] = found;
  const y = String(year).padStart(4, '0');
  if (bucket === 'year') return y;
  if (bucket === 'quarter') return `${y}-Q${String(Math.ceil(month / 3))}`;
  return `${y}-${String(month).padStart(2, '0')}`;
}

/** The period after `period`. */
function next(period: string, bucket: TimeBucket): string {
  const year = Number(period.slice(0, 4));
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
