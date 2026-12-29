// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a live grant is rated red, amber or green (ADR 0126), worked out from
// its own records and never typed in. Six checks each look at one thing. A
// check says how far the grant is from where it should be, and the
// organisation's thresholds turn that into a colour. The grant is as red as
// its reddest check, so a rating always comes with the checks that gave it.
//
// A check with nothing to look at, such as spending on a grant with no
// budget, is not checked, and never counts as green. A grant with no check
// to go on is not rated.
//
// Everything here takes the day it is asked about, so the same rules say how
// a grant stood at the end of an earlier month.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { plannedSeries, type SpendPoint } from '../award/spend.ts';
import { riskBand, riskBands } from '../risks/routes.ts';

/** The colours, worst first. */
export const ratings = ['red', 'amber', 'green'] as const;

export type Rating = (typeof ratings)[number];

export const ratingSchema = z.enum(ratings);

/** What each colour is called and what it asks of staff. The word is always shown beside the colour. */
export const ratingWords = {
  red: { name: 'Red', means: 'Needs action' },
  amber: { name: 'Amber', means: 'Needs watching' },
  green: { name: 'Green', means: 'On track' },
} as const satisfies Record<Rating, { name: string; means: string }>;

/**
 * What a grant is checked on, in the order shown. `unit` is what its
 * thresholds count, `amber` and `red` where they ship, and `most` the
 * largest a threshold may be.
 */
export const ratingChecks = {
  reports: {
    label: 'Reports',
    about: 'How late the most overdue progress report is.',
    unit: 'days',
    amber: 1,
    red: 28,
    most: 365,
  },
  payments: {
    label: 'Payments',
    about: 'How late a payment is, unless Payments has it or a condition is holding it.',
    unit: 'days',
    amber: 7,
    red: 30,
    most: 365,
  },
  conditions: {
    label: 'Conditions',
    about: 'How long a condition nobody has met has held up a payment that is due.',
    unit: 'days',
    amber: 1,
    red: 30,
    most: 365,
  },
  end_date: {
    label: 'End date',
    about: 'How long ago the grant ended, if nobody has closed it.',
    unit: 'days',
    amber: 30,
    red: 90,
    most: 730,
  },
  spending: {
    label: 'Spending',
    about: 'How far the spending last reported is from the budget’s plan, over or under.',
    unit: 'percent',
    amber: 15,
    red: 30,
    most: 100,
  },
  risks: {
    label: 'Risks',
    about: 'The highest score of any open risk: likelihood times impact, out of 25.',
    unit: 'score',
    amber: 10,
    red: 15,
    most: 25,
  },
} as const;

export type RatingCheck = keyof typeof ratingChecks;

export const ratingCheckKeys = Object.keys(ratingChecks) as [RatingCheck, ...RatingCheck[]];

export const ratingCheckSchema = z.enum(ratingCheckKeys);

/** When a check turns amber and red. One that is off looks at nothing. */
export interface CheckThresholds {
  readonly on: boolean;
  readonly amber: number;
  readonly red: number;
}

export type RatingRules = Readonly<Record<RatingCheck, CheckThresholds>>;

export const shippedRatingRules: RatingRules = Object.fromEntries(
  ratingCheckKeys.map((key) => [
    key,
    { on: true, amber: ratingChecks[key].amber, red: ratingChecks[key].red },
  ]),
) as unknown as RatingRules;

/** One grant's records, as the checks use them. Every date is the funder's own day, `YYYY-MM-DD`. */
export interface RatingFacts {
  /** The day it became live: released, and its agreement accepted where it has one. */
  readonly liveOn: string;
  readonly closedOn: string | null;
  /** When the work starts and ends: the plan for spending runs between the two, whatever its periods are. */
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly reports: readonly {
    readonly title: string;
    readonly dueOn: string;
    /** The day it first came in. */
    readonly sentOn: string | null;
    /** The day it was sent back, while it has not been sent again. */
    readonly returnedOn: string | null;
  }[];
  readonly payments: readonly {
    readonly id: string;
    readonly dueOn: string;
    /** The day it was sent to Payments, which has it from then on. */
    readonly sentOn: string | null;
    readonly paidOn: string | null;
  }[];
  readonly conditions: readonly {
    /** The payment it holds, or null for one that holds them all. */
    readonly paymentId: string | null;
    readonly decidedOn: string | null;
  }[];
  readonly plan: Parameters<typeof plannedSeries>[0];
  readonly spending: readonly {
    readonly upTo: string;
    readonly reportedOn: string;
    readonly minor: number;
  }[];
  readonly risks: readonly {
    readonly on: string;
    readonly riskId: string;
    readonly score: number;
    readonly open: boolean;
  }[];
}

/** What a check found: how far off it is, in its own unit, and the words that say so. */
interface Found {
  readonly value: number;
  readonly words: string;
}

export const checkResultSchema = z.object({
  check: ratingCheckSchema,
  /** Null for a check with nothing to look at. */
  rating: ratingSchema.nullable(),
  /** What it found, in one sentence without a full stop, such as "1 report is 34 days late". */
  words: z.string(),
});

export type CheckResult = z.infer<typeof checkResultSchema>;

const DAY = 24 * 60 * 60 * 1000;

/** Whole days from one `YYYY-MM-DD` to another. */
export const daysFromTo = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const days = (count: number) => (count === 1 ? '1 day' : `${formatNumber(count)} days`);

const worst = (values: readonly number[]) => values.reduce((a, b) => Math.max(a, b), 0);

/** Whether a grant was live on a day. */
export const liveOn = ({ liveOn: from, closedOn }: RatingFacts, day: string): boolean =>
  from <= day && (closedOn === null || closedOn > day);

function reports({ reports: all }: RatingFacts, day: string): Found | null {
  if (all.length === 0) return null;
  const late = all
    .filter(
      ({ dueOn, sentOn, returnedOn }) =>
        dueOn < day &&
        (sentOn === null || sentOn > day || (returnedOn !== null && returnedOn <= day)),
    )
    .map(({ dueOn }) => daysFromTo(dueOn, day));
  const value = worst(late);
  if (late.length === 0) return { value, words: 'No report is late' };
  return {
    value,
    words:
      late.length === 1
        ? `1 report is ${days(value)} late`
        : `${formatNumber(late.length)} reports are late, one by ${days(value)}`,
  };
}

/**
 * The payments due before a day that staff had neither paid nor sent to
 * Payments by it, as the grant's own page calls them late, each with whether
 * a condition held it that day.
 */
function overdue({ payments: all, conditions }: RatingFacts, day: string) {
  const open = conditions.filter(({ decidedOn }) => decidedOn === null || decidedOn > day);
  return {
    open,
    late: all
      .filter(
        ({ dueOn, sentOn, paidOn }) =>
          dueOn < day && (paidOn === null || paidOn > day) && (sentOn === null || sentOn > day),
      )
      .map(({ id, dueOn }) => ({
        days: daysFromTo(dueOn, day),
        held: open.some(({ paymentId }) => paymentId === null || paymentId === id),
      })),
  };
}

function payments(facts: RatingFacts, day: string): Found | null {
  if (facts.payments.length === 0) return null;
  const late = overdue(facts, day).late.filter(({ held }) => !held);
  const value = worst(late.map((payment) => payment.days));
  if (late.length === 0) return { value, words: 'No payment is late' };
  return {
    value,
    words:
      late.length === 1
        ? `1 payment is ${days(value)} late`
        : `${formatNumber(late.length)} payments are late, one by ${days(value)}`,
  };
}

function conditions(facts: RatingFacts, day: string): Found | null {
  if (facts.conditions.length === 0) return null;
  const { open, late } = overdue(facts, day);
  const held = late.filter((payment) => payment.held);
  const value = worst(held.map((payment) => payment.days));
  if (held.length > 0) {
    return { value, words: `A condition has held up a payment for ${days(value)}` };
  }
  return {
    value,
    words:
      open.length === 0
        ? 'Every condition is settled'
        : `${open.length === 1 ? '1 condition is' : `${formatNumber(open.length)} conditions are`} open, holding up nothing yet`,
  };
}

function endDate({ endsOn }: RatingFacts, day: string): Found | null {
  if (endsOn === null) return null;
  const past = daysFromTo(endsOn, day);
  return past <= 0
    ? { value: 0, words: past === 0 ? 'It ends today' : `It ends in ${days(-past)}` }
    : { value: past, words: `It ended ${days(past)} ago and is not closed` };
}

/** What was planned to be spent by a day, going evenly from the end of one period to the end of the next. */
export function plannedBy(plan: readonly SpendPoint[], day: string): number {
  const after = plan.findIndex(({ date }) => date >= day);
  const last = plan.at(-1);
  if (last === undefined) return 0;
  if (after === -1) return last.value;
  const to = plan[after];
  const from = plan[after - 1];
  if (to === undefined || from === undefined) return 0;
  const share = daysFromTo(from.date, day) / Math.max(1, daysFromTo(from.date, to.date));
  return Math.round(from.value + (to.value - from.value) * share);
}

/**
 * The plan over the days the work runs. A grant that starts or ends part of
 * the way through a period spends that period's money in the part it has, so
 * nothing was planned before it starts, and all of it by the day it ends.
 */
export function planWithin(
  plan: readonly SpendPoint[],
  startsOn: string,
  endsOn: string | null,
): readonly SpendPoint[] {
  const first = plan[0];
  const last = plan.at(-1);
  if (first === undefined || last === undefined) return plan;
  const from = startsOn > first.date ? startsOn : first.date;
  const to = endsOn !== null && endsOn < last.date ? endsOn : last.date;
  // Dates that leave the budget no days at all say nothing about when it is spent.
  if (from >= to) return plan;
  return [
    { date: from, value: 0 },
    ...plan.filter(({ date }) => date > from && date < to),
    { date: to, value: last.value },
  ];
}

/** What was spent and what was planned by the same day, from the last spending reported by `day`. */
export function spendingBy(
  { plan, spending, startsOn, endsOn }: RatingFacts,
  day: string,
): { readonly spentMinor: number; readonly plannedMinor: number } | null {
  const [last] = spending
    .filter(({ reportedOn, upTo }) => reportedOn <= day && upTo <= day)
    .sort((a, b) => b.upTo.localeCompare(a.upTo));
  if (last === undefined) return null;
  const plannedMinor = plannedBy(planWithin(plannedSeries(plan), startsOn, endsOn), last.upTo);
  return plannedMinor <= 0 ? null : { spentMinor: last.minor, plannedMinor };
}

/** How far off the plan spending is, as a whole percentage of the plan, and which way. */
export function offPlan(spentMinor: number, plannedMinor: number): Found {
  const off = Math.round(((spentMinor - plannedMinor) / plannedMinor) * 100);
  return {
    value: Math.abs(off),
    words:
      off === 0
        ? 'Spending is on plan'
        : `Spending is ${formatNumber(Math.abs(off))}% ${off > 0 ? 'over' : 'under'} plan`,
  };
}

function spending(facts: RatingFacts, day: string): Found | null {
  const by = spendingBy(facts, day);
  return by === null ? null : offPlan(by.spentMinor, by.plannedMinor);
}

function risks({ risks: reviews }: RatingFacts, day: string): Found | null {
  const latest = new Map<string, RatingFacts['risks'][number]>();
  // Reviews come oldest first, so the last one kept is where the risk stood.
  for (const review of reviews) if (review.on <= day) latest.set(review.riskId, review);
  if (latest.size === 0) return null;
  const open = [...latest.values()].filter((review) => review.open);
  const value = worst(open.map(({ score }) => score));
  return {
    value,
    words:
      open.length === 0
        ? 'No risk is open'
        : `${open.length === 1 ? '1 risk is open, scored' : `${formatNumber(open.length)} risks are open, the highest scored`} ${formatNumber(value)} of 25 (${riskBands[riskBand(value)].toLowerCase()})`,
  };
}

const finders: Record<RatingCheck, (facts: RatingFacts, day: string) => Found | null> = {
  reports,
  payments,
  conditions,
  end_date: endDate,
  spending,
  risks,
};

const nothingToCheck: Record<RatingCheck, string> = {
  reports: 'No reports are asked for',
  payments: 'No payments are scheduled',
  conditions: 'It has no conditions',
  end_date: 'No end date is recorded',
  spending: 'No spending is reported against a plan',
  risks: 'No risks are recorded',
};

/** What a value that should be low rates: red from the red threshold, amber from the amber one. */
export const rateLow = (value: number, { amber, red }: Omit<CheckThresholds, 'on'>): Rating =>
  value >= red ? 'red' : value >= amber ? 'amber' : 'green';

/** What a value that should be high rates: red below the red threshold, amber below the amber one. */
export const rateHigh = (value: number, { amber, red }: Omit<CheckThresholds, 'on'>): Rating =>
  value < red ? 'red' : value < amber ? 'amber' : 'green';

/** The reddest of some ratings; null when there are none. */
export const reddest = (given: readonly (Rating | null)[]): Rating | null =>
  ratings.find((rating) => given.includes(rating)) ?? null;

/** Every check that is on, in order, as it stood on a day. */
export function checksOn(facts: RatingFacts, rules: RatingRules, day: string): CheckResult[] {
  return ratingCheckKeys
    .filter((check) => rules[check].on)
    .map((check) => {
      const found = finders[check](facts, day);
      return found === null
        ? { check, rating: null, words: nothingToCheck[check] }
        : { check, rating: rateLow(found.value, rules[check]), words: found.words };
    });
}

/** The rating the checks come to; null for a grant with nothing to check. */
export const workedOut = (checks: readonly CheckResult[]): Rating | null =>
  reddest(checks.map(({ rating }) => rating));

/** The checks that gave a rating: every one as red as it, or none for a grant that is green or not rated. */
export const reasonsFor = (checks: readonly CheckResult[]): CheckResult[] => {
  const rating = workedOut(checks);
  return rating === null || rating === 'green'
    ? []
    : checks.filter((result) => result.rating === rating);
};
