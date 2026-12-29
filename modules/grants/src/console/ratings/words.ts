// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the rating and scorecard pages say about their figures.

import { formatDay, formatNumber } from '@pixel-scientists/domain/platform';

import {
  ratingChecks,
  ratings,
  scorecardMeasures,
  type CheckThresholds,
  type GrantRating,
  type Rating,
  type RatingCheck,
  type RatingCounts,
  type Scorecard,
  type ScorecardMeasure,
  type ScorecardRow,
} from '../../contracts/index.ts';

/** A rating, or `none` for a grant with nothing to check. */
export type Shown = Rating | 'none';

export const shownRatings: readonly Shown[] = [...ratings, 'none'];

/** A check's threshold in its own unit: "7 days", "15%", "10 of 25". */
export function inUnits(check: RatingCheck, value: number): string {
  switch (ratingChecks[check].unit) {
    case 'days':
      return value === 1 ? '1 day' : `${formatNumber(value)} days`;
    case 'percent':
      return `${formatNumber(value)}%`;
    case 'score':
      return `${formatNumber(value)} of 25`;
  }
}

/** "Amber from 7 days, red from 30 days", with what the days are after where that is not plain. */
export const checkRule = (check: RatingCheck, { amber, red }: CheckThresholds): string =>
  check === 'end_date'
    ? `Amber ${inUnits(check, amber)} after it ends, red ${inUnits(check, red)} after`
    : `Amber from ${inUnits(check, amber)}, red from ${inUnits(check, red)}`;

/** "Amber below 85%, red below 70%", or "from" where a high figure is the worse one. */
export function measureRule(measure: ScorecardMeasure, { amber, red }: CheckThresholds): string {
  const word = scorecardMeasures[measure].good === 'high' ? 'below' : 'from';
  return `Amber ${word} ${String(amber)}%, red ${word} ${String(red)}%`;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Why a grant has its rating, in one sentence. */
export function whyRated({ rating, workedOut, byHand, checks }: GrantRating): string {
  if (byHand !== null) return byHand.reason;
  if (rating === null) return 'There is nothing on this grant to check yet.';
  if (workedOut === 'green') {
    const checked = checks.filter((one) => one.rating !== null).length;
    return checked === 1
      ? 'The one check made is green.'
      : `All ${String(checked)} checks made are green.`;
  }
  const words = checks.filter((one) => one.rating === rating).map((one) => lowerFirst(one.words));
  const last = words.at(-1) ?? '';
  return `Because ${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${last}` : last}.`;
}

/** The figure at the end of last month beside today's: "Up from 6 at the end of November". */
export function sinceLastMonth(now: number, months: Scorecard['months'], rating: Shown): string {
  const before = months.at(-2);
  if (before === undefined) return '';
  const month = formatDay(before.day, { month: 'long' });
  const then = before[rating];
  return then === now
    ? `The same as at the end of ${month}`
    : `${now > then ? 'Up' : 'Down'} from ${formatNumber(then)} at the end of ${month}`;
}

export const liveIn = ({ red, amber, green, none }: RatingCounts): number =>
  red + amber + green + none;

/** What the months show: how many are off track today, and at the end of last month. */
export function monthsTakeaway(months: Scorecard['months']): string {
  const today = months.at(-1);
  if (today === undefined) return '';
  const off = today.red + today.amber;
  const live = liveIn(today);
  const before = months.at(-2);
  const then = before === undefined ? null : before.red + before.amber;
  const compared =
    then === null || before === undefined
      ? ''
      : `, ${then === off ? 'the same as' : off > then ? `up from ${formatNumber(then)}` : `down from ${formatNumber(then)}`} at the end of ${formatDay(before.day, { month: 'long' })}`;
  return `${formatNumber(off)} of ${formatNumber(live)} live ${live === 1 ? 'grant is' : 'grants are'} red or amber today${compared}.`;
}

/** The check that finds the most grants red or amber, in a sentence. */
export function checksTakeaway({ checks }: ScorecardRow): string {
  const [most] = [...checks].sort((a, b) => b.red + b.amber - (a.red + a.amber));
  const found = most === undefined ? 0 : most.red + most.amber;
  if (most === undefined || found === 0) return 'No check finds a grant red or amber today.';
  return `Most often it is ${ratingChecks[most.check].label.toLowerCase()}: ${formatNumber(found)} of the ${formatNumber(most.checked)} ${most.checked === 1 ? 'grant' : 'grants'} checked ${found === 1 ? 'is' : 'are'} red or amber.`;
}

const rank = (rating: Rating | null) =>
  rating === null ? ratings.length : ratings.indexOf(rating);

export type ProgrammeSort = 'programme' | 'rating' | 'live';

/** Programmes in the order asked for, by name where two are equal. */
export function sortProgrammes(
  rows: readonly ScorecardRow[],
  { key, direction }: { key: ProgrammeSort; direction: 'ascending' | 'descending' },
): ScorecardRow[] {
  const way = direction === 'ascending' ? 1 : -1;
  const value = (row: ScorecardRow) =>
    key === 'live' ? row.live : key === 'rating' ? rank(row.rating) : 0;
  // They arrive by name, and a sort keeps equal rows in the order they came.
  const sorted = [...rows].sort((a, b) => way * (value(a) - value(b)));
  return key === 'programme' && way === -1 ? sorted.reverse() : sorted;
}
