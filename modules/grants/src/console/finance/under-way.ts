// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applications under way: reading the counts, and saying which round to look
// at first.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { ENOUGH_TO_COUNT, getApplicationsUnderWay, roughly } from '../../contracts/index.ts';
import type { ApplicationsUnderWay, Lately } from '../../contracts/index.ts';
import { dayIn } from './dashboards.ts';
import { daysBetween } from './grants.ts';

export const loadUnderWay = () => call(getApplicationsUnderWay, {});

export type RoundUnderWay = ApplicationsUnderWay['rounds'][number];

/** A round's figure for this week, or words where the API holds the number back. */
export function latelyWords(figure: Lately): string {
  if (figure === null) return 'Too few to say';
  return typeof figure === 'number' ? formatNumber(figure) : roughly[figure];
}

/** Said after a total that leaves out the rounds whose figures are held back. */
export const countedWords = (rounds: readonly RoundUnderWay[]): string =>
  rounds.some(({ startedLately }) => typeof startedLately !== 'number')
    ? `, in rounds with ${String(ENOUGH_TO_COUNT)} or more`
    : '';

/** This week's figures over the rounds that give them as numbers, or null where none does. */
export function latelyIn(
  rounds: readonly RoundUnderWay[],
): { unsent: number; started: number; changed: number } | null {
  const given = rounds.flatMap(({ unsent, startedLately, changedLately }) =>
    unsent === 0 || typeof startedLately !== 'number' || typeof changedLately !== 'number'
      ? []
      : [{ unsent, started: startedLately, changed: changedLately }],
  );
  if (given.length === 0) return null;
  const total = (key: 'unsent' | 'started' | 'changed') =>
    given.reduce((sum, each) => sum + each[key], 0);
  return { unsent: total('unsent'), started: total('started'), changed: total('changed') };
}

/** Whole days until the round closes, by its own clock: 0 on the day itself. */
export const daysLeft = (round: Pick<RoundUnderWay, 'closesAt' | 'timezone'>, now: Date) =>
  Math.max(
    0,
    daysBetween(dayIn(now, round.timezone), dayIn(new Date(round.closesAt), round.timezone)),
  );

/** "today", "tomorrow", "in 12 days". */
export const closesWords = (days: number): string =>
  days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${formatNumber(days)} days`;

/** A round this near to closing is the one to remind people about. */
const NEAR = 14;

/** What to notice, in a sentence: the round closing soonest with applications not sent. */
export function nearestWords(rounds: readonly RoundUnderWay[], now: Date): string {
  const unsent = rounds.filter((round) => round.unsent > 0);
  if (unsent.length === 0) return 'Nobody has an application waiting to be sent.';
  // They come soonest to close first.
  const near = unsent.find((round) => daysLeft(round, now) <= NEAR);
  if (near === undefined) {
    const total = unsent.reduce((sum, round) => sum + round.unsent, 0);
    return `${formatNumber(total)} ${total === 1 ? 'application is' : 'applications are'} being written, and no round with any closes in the next ${String(NEAR)} days.`;
  }
  return `${near.programme.title}, ${near.title} closes ${closesWords(daysLeft(near, now))} with ${formatNumber(near.unsent)} still to be sent.`;
}
