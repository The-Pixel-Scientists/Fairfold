// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a scorecard measures, worked out from the same records as the ratings
// (ADR 0127). Pure, so the tests need no database. Each measure takes a day,
// which gives the figure for the time before with the same rules.

import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  offPlan,
  rateHigh,
  rateLow,
  ratingCheckKeys,
  reddest,
  scorecardMeasureKeys,
  spendingBy,
  type GrantRating,
  type MeasureResult,
  type RatingCounts,
  type RatingRulesInput,
  type ScorecardMeasure,
  type ScorecardRow,
} from '../../contracts/index.ts';
import { ratingOn, type RatedGrant } from './read.ts';

const DAY = 24 * 60 * 60 * 1000;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** The same day `months` earlier, or the last day of that month where it is shorter. */
export function monthsBefore(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - months, Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
}

/** The last day of each of the `count` months before the one `day` is in, oldest first. */
export function monthEndsBefore(day: string, count: number): string[] {
  const [year = 0, month = 1] = day.split('-').map(Number);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(year, month - 1 - (count - 1 - index), 0)).toISOString().slice(0, 10),
  );
}

/** How many of some ratings are each colour. */
export function countRatings(given: readonly (GrantRating | null)[]): RatingCounts {
  const counts = { red: 0, amber: 0, green: 0, none: 0 };
  for (const one of given) if (one !== null) counts[one.rating ?? 'none'] += 1;
  return counts;
}

/** A figure before it is rated: a whole percentage and what it is made of. */
interface Measured {
  readonly value: number;
  readonly words: string;
}

const share = (part: number, whole: number, words: string): Measured | null =>
  whole === 0
    ? null
    : {
        // All but one of 300 is not all of them, so it never rounds up to 100%.
        value: part === whole ? 100 : Math.min(99, Math.round((part / whole) * 100)),
        words: `${formatNumber(part)} of ${formatNumber(whole)} ${words}`,
      };

/**
 * Something due in the 12 months to a day: on time, late, or neither yet. It
 * is late from the day its check would turn amber, so a rule and a measure
 * never disagree about what on time means.
 */
function timely(
  dueOn: string,
  doneOn: string | null,
  graceDays: number,
  day: string,
): 'on_time' | 'late' | null {
  if (dueOn >= day || dueOn < monthsBefore(day, 12)) return null;
  const last = addDays(dueOn, graceDays - 1);
  const done = doneOn !== null && doneOn <= day ? doneOn : null;
  if (done !== null) return done <= last ? 'on_time' : 'late';
  return last < day ? 'late' : null;
}

function shareOnTime(found: readonly ('on_time' | 'late' | null)[], what: string) {
  const counted = found.filter((one) => one !== null);
  return share(
    counted.filter((one) => one === 'on_time').length,
    counted.length,
    counted.length === 1 ? what : `${what}s`,
  );
}

function reportsOnTime(grants: readonly RatedGrant[], rules: RatingRulesInput, day: string) {
  const found = grants.flatMap((grant) =>
    grant.liveOn > day
      ? []
      : grant.reports
          // Nobody chases a report due once the grant had closed.
          .filter(({ dueOn }) => grant.closedOn === null || dueOn < grant.closedOn)
          .map(({ dueOn, sentOn }) => timely(dueOn, sentOn, rules.checks.reports.amber, day)),
  );
  return shareOnTime(found, 'report');
}

function paymentsOnTime(grants: readonly RatedGrant[], rules: RatingRulesInput, day: string) {
  const found = grants.flatMap((grant) =>
    grant.liveOn > day
      ? []
      : grant.payments.map(({ id, dueOn, paidOn }) => {
          const holding = grant.conditions.filter(
            ({ paymentId }) => paymentId === null || paymentId === id,
          );
          const unpaid = paidOn === null || paidOn > day;
          const closed = grant.closedOn !== null && grant.closedOn <= day;
          const held = holding.some(({ decidedOn }) => decidedOn === null || decidedOn > day);
          // Closing a grant ends what was not paid, and a condition says why one waits.
          if (unpaid && (closed || held)) return null;
          // One that a condition held is due from the day the condition was settled.
          const settled = holding.reduce(
            (latest, { decidedOn }) =>
              decidedOn !== null && decidedOn > latest ? decidedOn : latest,
            dueOn,
          );
          return timely(settled, paidOn, rules.checks.payments.amber, day);
        }),
  );
  return shareOnTime(found, 'payment');
}

/** Turns a grant's money into the base currency; null where there is no rate. */
export type InBase = (grantId: string, minor: number) => number | null;

function spending(
  grants: readonly RatedGrant[],
  rated: ReadonlyMap<string, GrantRating>,
  day: string,
  inBase: InBase,
): Measured | null {
  let spent = 0;
  let planned = 0;
  let counted = 0;
  for (const grant of grants) {
    const by = rated.has(grant.id) ? spendingBy(grant, day) : null;
    if (by === null) continue;
    const [spentHere, plannedHere] = [
      inBase(grant.id, by.spentMinor),
      inBase(grant.id, by.plannedMinor),
    ];
    if (spentHere === null || plannedHere === null) continue;
    spent += spentHere;
    planned += plannedHere;
    counted += 1;
  }
  if (planned <= 0) return null;
  const { value } = offPlan(spent, planned);
  const way = value === 0 ? 'on plan' : spent > planned ? 'over plan' : 'under plan';
  return {
    value,
    words: `${way}, across ${counted === 1 ? '1 grant' : `${formatNumber(counted)} grants`}`,
  };
}

const NOTHING: Record<ScorecardMeasure, string> = {
  on_track: 'None rated yet',
  reports_on_time: 'None were due',
  payments_on_time: 'None were due',
  spending: 'None reported yet',
};

/** What each figure is compared with: `months` earlier, in words. */
const BEFORE: Record<ScorecardMeasure, { months: number; when: string }> = {
  on_track: { months: 3, when: '3 months ago' },
  reports_on_time: { months: 12, when: 'The year before' },
  payments_on_time: { months: 12, when: 'The year before' },
  spending: { months: 3, when: '3 months ago' },
};

/** Each grant's rating as it stood on a day, for those that were live. */
export const ratedOn = (
  grants: readonly RatedGrant[],
  rules: RatingRulesInput,
  day: string,
): ReadonlyMap<string, GrantRating> =>
  new Map(
    grants.flatMap((grant) => {
      const rating = ratingOn(grant, rules, day);
      return rating === null ? [] : [[grant.id, rating] as const];
    }),
  );

function measure(
  key: ScorecardMeasure,
  grants: readonly RatedGrant[],
  rated: ReadonlyMap<string, GrantRating>,
  rules: RatingRulesInput,
  day: string,
  inBase: InBase,
): Measured | null {
  switch (key) {
    case 'on_track': {
      const { red, amber, green } = countRatings(grants.map(({ id }) => rated.get(id) ?? null));
      const whole = red + amber + green;
      return share(green, whole, whole === 1 ? 'grant' : 'grants');
    }
    case 'reports_on_time':
      return reportsOnTime(grants, rules, day);
    case 'payments_on_time':
      return paymentsOnTime(grants, rules, day);
    case 'spending':
      return spending(grants, rated, day, inBase);
  }
}

/**
 * The grants behind one figure, each with what it adds, by id: those with a
 * report or a payment counted as late, or with spending that was compared.
 * None when no figure is asked about.
 */
export function behindMeasure(
  grants: readonly RatedGrant[],
  rated: ReadonlyMap<string, GrantRating>,
  rules: RatingRulesInput,
  key: 'reports_on_time' | 'payments_on_time' | 'spending' | undefined,
  day: string,
): ReadonlyMap<string, string> {
  const wordsOf = (grant: RatedGrant): string | null => {
    if (key === undefined) return null;
    if (key === 'spending') {
      const by = rated.has(grant.id) ? spendingBy(grant, day) : null;
      return by === null ? null : offPlan(by.spentMinor, by.plannedMinor).words;
    }
    const one = (key === 'reports_on_time' ? reportsOnTime : paymentsOnTime)([grant], rules, day);
    return one === null || one.value === 100 ? null : `${one.words} on time in the last 12 months`;
  };
  return new Map(
    grants.flatMap((grant) => {
      const words = wordsOf(grant);
      return words === null ? [] : [[grant.id, words] as const];
    }),
  );
}

/** One line of the scorecard: some grants, with everything the page shows about them. */
export function rowOf(
  { id, title }: { readonly id: string | null; readonly title: string },
  grants: readonly RatedGrant[],
  ratedBy: (day: string) => ReadonlyMap<string, GrantRating>,
  rules: RatingRulesInput,
  today: string,
  inBase: InBase,
  money: { readonly awardedMinor: number; readonly paidMinor: number },
): ScorecardRow {
  const rated = ratedBy(today);
  const live = grants.flatMap((grant) => {
    const rating = rated.get(grant.id);
    return rating === undefined ? [] : [rating];
  });
  const measures = scorecardMeasureKeys
    .filter((key) => rules.measures[key].on)
    .map((key): MeasureResult => {
      const now = measure(key, grants, rated, rules, today, inBase);
      if (now === null) {
        return { measure: key, rating: null, value: null, words: NOTHING[key], before: null };
      }
      const { months, when } = BEFORE[key];
      const then = monthsBefore(today, months);
      const before = measure(key, grants, ratedBy(then), rules, then, inBase);
      const rate = key === 'spending' ? rateLow : rateHigh;
      return {
        measure: key,
        rating: rate(now.value, rules.measures[key]),
        value: now.value,
        words: now.words,
        before: before === null ? null : { value: before.value, when },
      };
    });
  return {
    id,
    title,
    live: live.length,
    ...money,
    rating: reddest(measures.map(({ rating }) => rating)),
    counts: countRatings(live),
    measures,
    checks: ratingCheckKeys
      .filter((check) => rules.checks[check].on)
      .map((check) => {
        const found = live.flatMap(({ checks }) =>
          checks.filter((result) => result.check === check && result.rating !== null),
        );
        return {
          check,
          checked: found.length,
          amber: found.filter(({ rating }) => rating === 'amber').length,
          red: found.filter(({ rating }) => rating === 'red').length,
        };
      }),
  };
}
