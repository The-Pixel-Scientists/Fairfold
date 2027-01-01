// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures, periods and choices in the words the screens use.

import { dateFormatOf } from '@pixel-scientists/domain/platform';
import {
  figureLabel,
  figureText,
  formatFigure,
  parseFigure,
  resultSourceWords,
} from '../contracts/index.ts';
import type {
  Figure,
  IndicatorAggregation,
  IndicatorDirection,
  IndicatorSummary,
  IndicatorUnit,
  Measure,
} from '../contracts/index.ts';

export { figureLabel, figureText, formatFigure, parseFigure };
export type { Figure, Measure };

export const unitWords = {
  count: 'Count',
  people: 'People',
  percentage: 'Percentage',
  money: 'Money',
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

export const sourceWords = resultSourceWords;

/**
 * Said beside progress where the target counts less than the whole result: it
 * is for some dates, or one programme. Null where the two are the same.
 */
export function countedWords(
  { value, target, towardsTarget }: Pick<IndicatorSummary, 'value' | 'target' | 'towardsTarget'>,
  indicator: Measure,
): string | null {
  if (target === null || value === null || value === towardsTarget) return null;
  return towardsTarget === null
    ? 'No results in the dates and programme of the target yet'
    : `Counts ${formatFigure(indicator, towardsTarget)}, in the dates and programme of the target`;
}

/** Whose work a target or result is about, by the programme's title. */
export function scopeWords(
  programmeId: string | null,
  programmes: readonly { readonly id: string; readonly title: string }[],
): string {
  if (programmeId === null) return 'All programmes';
  return programmes.find(({ id }) => id === programmeId)?.title ?? 'One programme';
}

/**
 * How far the results that count towards the target have got, as a whole
 * percentage from 0. Where lower is better, it counts from the baseline down to the
 * target. Null when there is no figure to compare, or no distance to cover.
 */
export function progressPercent(
  summary: Pick<IndicatorSummary, 'towardsTarget' | 'target' | 'baseline'>,
  direction: IndicatorDirection,
): number | null {
  const { towardsTarget: value, target, baseline } = summary;
  if (value === null || target === null) return null;
  if (direction === 'increase')
    return target === 0 ? null : Math.max(0, Math.round((value / target) * 100));
  if (baseline === null || baseline === target) return null;
  return Math.max(0, Math.round(((baseline - value) / (baseline - target)) * 100));
}

const days = dateFormatOf({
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
