// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long decisions take, worked out from when each application was sent,
// decided and told (contracts/finance/dashboards.ts). A median, not an
// average: one application held up for a year should not make every other
// one look slow.

import type { DecisionTimes } from '../../contracts/index.ts';

export interface DecisionTiming {
  readonly sentAt: Date;
  /** When the decision that stands was recorded, or null while there is none. */
  readonly decidedAt: Date | null;
  readonly toldAt: Date | null;
}

const DAY = 24 * 60 * 60 * 1000;

/** The most weeks each band covers; what took longer goes in one more. */
const BAND_WEEKS = [2, 4, 8, 12, 16, 26];

/** Below this many decisions, nine in ten is one application and says nothing. */
const ENOUGH = 10;

const daysFrom = (start: Date, end: Date) => (end.getTime() - start.getTime()) / DAY;

/** The middle value, or the mean of the two in the middle, as whole days. */
function median(days: readonly number[]): number | null {
  const sorted = [...days].sort((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  const lower = sorted[Math.ceil(sorted.length / 2) - 1];
  return upper === undefined || lower === undefined ? null : Math.round((lower + upper) / 2);
}

const longest = (days: readonly number[]) =>
  days.length === 0 ? null : Math.round(days.reduce((most, each) => Math.max(most, each), 0));

export function decisionTimes(timings: readonly DecisionTiming[], now: Date): DecisionTimes {
  // A record brought in from another system may say it was decided before it was sent.
  const taken = timings.flatMap(({ sentAt, decidedAt }) =>
    decidedAt === null || decidedAt < sentAt ? [] : [daysFrom(sentAt, decidedAt)],
  );
  const told = timings.flatMap(({ sentAt, toldAt }) =>
    toldAt === null || toldAt < sentAt ? [] : [daysFrom(sentAt, toldAt)],
  );
  const waits = timings.flatMap(({ sentAt, decidedAt }) =>
    decidedAt === null ? [Math.max(0, daysFrom(sentAt, now))] : [],
  );
  const inOrder = [...taken].sort((a, b) => a - b);
  const ninth = inOrder[Math.ceil(inOrder.length * 0.9) - 1];
  return {
    decided: taken.length,
    medianDays: median(taken),
    mostDays: taken.length < ENOUGH || ninth === undefined ? null : Math.round(ninth),
    longestDays: longest(taken),
    told: told.length,
    toldMedianDays: median(told),
    waiting: waits.length,
    longestWaitDays: longest(waits),
    bands: [...BAND_WEEKS, null].map((weeks, index) => {
      const over = (BAND_WEEKS[index - 1] ?? 0) * 7;
      return {
        weeks,
        decided: taken.filter(
          (days) =>
            (index === 0 || Math.round(days) > over) &&
            (weeks === null || Math.round(days) <= weeks * 7),
        ).length,
      };
    }),
  };
}
