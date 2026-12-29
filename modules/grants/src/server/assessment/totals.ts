// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The arithmetic of the spread (ADR 0004), in hundredths of a point. A
// review's weighted total is the sum of weight times score over the sum of
// the weights. It is kept as it comes, and so is every mean and range worked
// out from it: each figure is rounded once, by `shown`, as it is sent. Means
// of rounded totals came out 0.01 away from the scores beside them.

/**
 * Takes off what a computer's fractions add far past the decimal point, so
 * that two figures that are the same on paper are equal here, and a half is
 * a half when it is rounded.
 */
const steady = (value: number) => Math.round(value * 1e6) / 1e6;

/** Hundredths as the points shown, to two decimal places, halves upward. */
export const shown = (hundredths: number): number => Math.round(steady(hundredths)) / 100;

/** The mean, in unrounded hundredths like its values, so that two a hair apart keep their order. Null with none. */
export const meanOf = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : steady(values.reduce((sum, value) => sum + value, 0) / values.length);

/**
 * A review's weighted total, in unrounded hundredths. A rubric whose weights
 * sum to zero totals zero. Not steadied: a third loses a hair by it, and the
 * hairs of a few totals add up to part two means that are the same on paper.
 */
export function weightedTotal(scores: readonly { weight: number; score: number }[]): number {
  const weights = scores.reduce((sum, { weight }) => sum + weight, 0);
  if (weights === 0) return 0;
  return (100 * scores.reduce((sum, { weight, score }) => sum + weight * score, 0)) / weights;
}

export interface Spread {
  readonly totals: number[];
  readonly lowest: number | null;
  readonly highest: number | null;
  readonly range: number | null;
  readonly mean: number | null;
}

/** The totals, given in unrounded hundredths, as points, lowest first, and the figures worked out from them. */
export function spreadOf(totals: readonly number[]): Spread {
  const sorted = [...totals].sort((a, b) => a - b);
  const lowest = sorted[0];
  const highest = sorted.at(-1);
  const mean = meanOf(sorted);
  if (lowest === undefined || highest === undefined || mean === null) {
    return { totals: [], lowest: null, highest: null, range: null, mean: null };
  }
  return {
    totals: sorted.map(shown),
    lowest: shown(lowest),
    highest: shown(highest),
    range: shown(highest - lowest),
    mean: shown(mean),
  };
}
