// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures, periods and choices in the words the screens use.

import { figureLabel, figureText, formatFigure, parseFigure } from '../contracts/index.ts';
import type {
  Figure,
  IndicatorAggregation,
  IndicatorDirection,
  IndicatorSummary,
  IndicatorUnit,
  Measure,
  ResultSource,
} from '../contracts/index.ts';

export { figureLabel, figureText, formatFigure, parseFigure };
export type { Figure, Measure };

export const unitWords = {
  count: 'Count',
  people: 'People',
  percentage: 'Percentage',
  money: 'Money in pounds',
  hours: 'Hours',
  number: 'Other number',
} as const satisfies Record<IndicatorUnit, string>;

export const directionWords = {
  increase: 'A higher figure is better',
  decrease: 'A lower figure is better',
} as const satisfies Record<IndicatorDirection, string>;

export const aggregationWords = {
  sum: 'Add the results up',
  average: 'Average the results',
  latest: 'Use the latest result',
} as const satisfies Record<IndicatorAggregation, string>;

export const sourceWords = {
  manual: 'Our own measurement',
  monitoring_report: "A grantee's report",
} as const satisfies Record<ResultSource, string>;

/** Whose work a target or result is about, by the programme's title. */
export function scopeWords(
  programmeId: string | null,
  programmes: readonly { readonly id: string; readonly title: string }[],
): string {
  if (programmeId === null) return 'All programmes';
  return programmes.find(({ id }) => id === programmeId)?.title ?? 'One programme';
}

/**
 * How far the combined results are towards the target, as a whole percentage
 * from 0. Where lower is better, it counts from the baseline down to the
 * target. Null when there is no figure to compare, or no distance to cover.
 */
export function progressPercent(
  summary: IndicatorSummary,
  direction: IndicatorDirection,
): number | null {
  const { value, target, baseline } = summary;
  if (value === null || target === null) return null;
  if (direction === 'increase')
    return target === 0 ? null : Math.max(0, Math.round((value / target) * 100));
  if (baseline === null || baseline === target) return null;
  return Math.max(0, Math.round(((baseline - value) / (baseline - target)) * 100));
}

const days = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01` as "1 April 2026". Anything else comes back as it was. */
export function formatDay(date: string): string {
  const parsed = /^\d{4}-\d{2}-\d{2}/.test(date)
    ? new Date(`${date.slice(0, 10)}T00:00:00Z`)
    : null;
  return parsed === null || Number.isNaN(parsed.getTime()) ? date : days.format(parsed);
}

export const formatPeriod = (start: string, end: string) =>
  `${formatDay(start)} to ${formatDay(end)}`;

/** A file's name without its type, as a first caption: "Attendance summary.pdf" is "Attendance summary". */
export function captionFrom(name: string): string {
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/[_]+/g, ' ').trim();
  return (stem === '' ? name : stem).slice(0, 200).trim();
}
