// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a rating turns amber and red, as an organisation sets it (ADR 0126):
// the checks on each grant, and the measures on each programme's scorecard.
// A tenant that has saved nothing has what ships. A change applies at once
// to every rating, past months on a chart included, since a rating is always
// worked out and never stored.

import { inOurWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  ratingCheckKeys,
  ratingChecks,
  shippedRatingRules,
  type CheckThresholds,
  type RatingCheck,
  type RatingRules,
} from './rating.ts';

/**
 * What a programme's scorecard measures, in the order shown, each as a
 * percentage. `good` says which way is better: a share that should be high,
 * or a distance from the plan that should be low. `short` heads a column.
 */
export const scorecardMeasures = {
  on_track: {
    label: 'Grants on track',
    short: 'On track',
    about: 'The share of its live grants rated green, of those with a rating.',
    good: 'high',
    amber: 80,
    red: 60,
  },
  reports_on_time: {
    label: 'Reports in on time',
    short: 'Reports on time',
    about: 'The share of progress reports due in the last 12 months that came in on time.',
    good: 'high',
    amber: 85,
    red: 70,
  },
  payments_on_time: {
    label: 'Payments made on time',
    short: 'Payments on time',
    about: 'The share of payments due in the last 12 months that were paid on time.',
    good: 'high',
    amber: 90,
    red: 75,
  },
  spending: {
    label: 'Spending against plan',
    short: 'Spending',
    about: 'How far spending on its live grants is from what their budgets planned, over or under.',
    good: 'low',
    amber: 10,
    red: 25,
  },
} as const;

export type ScorecardMeasure = keyof typeof scorecardMeasures;

export const scorecardMeasureKeys = Object.keys(scorecardMeasures) as [
  ScorecardMeasure,
  ...ScorecardMeasure[],
];

export const scorecardMeasureSchema = z.enum(scorecardMeasureKeys);

export type MeasureRules = Readonly<Record<ScorecardMeasure, CheckThresholds>>;

export const shippedMeasureRules: MeasureRules = Object.fromEntries(
  scorecardMeasureKeys.map((key) => [
    key,
    { on: true, amber: scorecardMeasures[key].amber, red: scorecardMeasures[key].red },
  ]),
) as unknown as MeasureRules;

export const ratingRuleMessages = {
  whole: 'Enter a whole number, 1 or more.',
  tooMuch: 'Enter a smaller number.',
  redAfterAmber: 'Red has to be more than amber.',
  redBelowAmber: 'Red has to be less than amber.',
  oneCheck: 'Keep at least one check on.',
} as const;

const threshold = (most: number) =>
  z
    .number(inOurWords(ratingRuleMessages.whole))
    .int(inOurWords(ratingRuleMessages.whole))
    .min(1, inOurWords(ratingRuleMessages.whole))
    .max(most, inOurWords(ratingRuleMessages.tooMuch));

/** A pair of thresholds, with red further from good than amber is. */
const thresholds = (most: number, good: 'high' | 'low') =>
  z
    .strictObject({ on: z.boolean(), amber: threshold(most), red: threshold(most) })
    .refine(({ amber, red }) => (good === 'low' ? red > amber : red < amber), {
      ...inOurWords(
        good === 'low' ? ratingRuleMessages.redAfterAmber : ratingRuleMessages.redBelowAmber,
      ),
      path: ['red'],
    });

type Thresholds = ReturnType<typeof thresholds>;

const checksSchema = z
  .strictObject(
    Object.fromEntries(
      ratingCheckKeys.map((key) => [key, thresholds(ratingChecks[key].most, 'low')]),
    ) as Record<RatingCheck, Thresholds>,
  )
  .refine((checks) => Object.values(checks).some(({ on }) => on), {
    ...inOurWords(ratingRuleMessages.oneCheck),
    path: [ratingCheckKeys[0], 'on'],
  });

const measuresSchema = z.strictObject(
  Object.fromEntries(
    scorecardMeasureKeys.map((key) => [key, thresholds(100, scorecardMeasures[key].good)]),
  ) as Record<ScorecardMeasure, Thresholds>,
);

export const ratingRulesInputSchema = z.strictObject({
  checks: checksSchema,
  measures: measuresSchema,
});

export type RatingRulesInput = z.input<typeof ratingRulesInputSchema>;

export const savedRatingRulesSchema = z.object({
  checks: checksSchema,
  measures: measuresSchema,
  /** When they were last saved; null while they are what ships. */
  updatedAt: z.iso.datetime().nullable(),
});

export type SavedRatingRules = z.infer<typeof savedRatingRulesSchema>;

export const shippedRules: { readonly checks: RatingRules; readonly measures: MeasureRules } = {
  checks: shippedRatingRules,
  measures: shippedMeasureRules,
};
