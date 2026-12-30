// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { meanOf, shown, spreadOf, weightedTotal } from './totals.ts';

describe('weightedTotal', () => {
  it('is the sum of weight times score over the sum of weights, in hundredths', () => {
    // (2*4 + 1*5 + 1*2) / 4 = 3.75
    expect(
      weightedTotal([
        { weight: 2, score: 4 },
        { weight: 1, score: 5 },
        { weight: 1, score: 2 },
      ]),
    ).toBe(375);
  });

  it('is not rounded until it is shown, to two decimal places, halves upward', () => {
    const third = weightedTotal([
      { weight: 1, score: 1 },
      { weight: 1, score: 1 },
      { weight: 1, score: 2 },
    ]);
    expect(third).toBeCloseTo(400 / 3, 5);
    expect(shown(third)).toBe(1.33);
    const half = weightedTotal([
      { weight: 3, score: 4 },
      { weight: 5, score: 3 },
    ]);
    expect(half).toBe(337.5);
    expect(shown(half)).toBe(3.38);
  });

  it('gives two applications the same mean where they have it on paper (#920)', () => {
    const meanFrom = (...reviews: number[][]) =>
      meanOf(reviews.map((scores) => weightedTotal(scores.map((score) => ({ weight: 1, score })))));
    // Both are 10/3.
    expect(meanFrom([3, 3, 4], [4, 3, 3])).toBe(meanFrom([4, 4, 3], [3, 3, 3]));
  });

  it('is zero without weights', () => {
    expect(weightedTotal([])).toBe(0);
    expect(weightedTotal([{ weight: 0, score: 5 }])).toBe(0);
  });
});

describe('spreadOf', () => {
  it('gives the totals lowest first with their lowest, highest, range and mean', () => {
    expect(spreadOf([375, 200, 333])).toEqual({
      totals: [2, 3.33, 3.75],
      lowest: 2,
      highest: 3.75,
      range: 1.75,
      mean: 3.03,
    });
  });

  it('needs no float subtraction', () => {
    expect(spreadOf([110, 140])).toMatchObject({ range: 0.3, mean: 1.25 });
  });

  // The cases of issue 811: each came out 0.01 away when worked out from rounded totals.
  it.each([
    {
      weights: [3, 2, 2],
      given: [
        [4, 4, 5],
        [3, 5, 5],
      ],
      mean: 4.21,
    },
    {
      weights: [3, 2, 2],
      given: [
        [2, 2, 2],
        [2, 2, 3],
      ],
      mean: 2.14,
    },
    {
      weights: [3, 2, 2],
      given: [
        [5, 5, 4],
        [4, 5, 4],
        [5, 5, 3],
      ],
      range: 0.43,
    },
    {
      weights: [2, 1],
      given: [
        [4, 4],
        [5, 4],
        [5, 4],
      ],
      mean: 4.44,
      range: 0.67,
    },
    {
      weights: [2, 1],
      given: [
        [3, 5],
        [3, 5],
        [4, 5],
      ],
      range: 0.67,
    },
  ])('rounds once: weights $weights, scores $given', ({ weights, given, ...figures }) => {
    const totals = given.map((scores) =>
      weightedTotal(scores.map((score, index) => ({ weight: weights[index] ?? 0, score }))),
    );
    expect(spreadOf(totals)).toMatchObject(figures);
  });
});

describe('meanOf', () => {
  it('gives the same mean whatever order the totals come in, so that level ones share a place', () => {
    const totals = [1100 / 3, 1300 / 3, 1100 / 3, 1000 / 7, 2900 / 7];
    expect(meanOf(totals)).toBe(meanOf([...totals].reverse()));
    expect(meanOf([])).toBeNull();
  });

  it('is empty, with no figures, when no review is submitted', () => {
    expect(spreadOf([])).toEqual({
      totals: [],
      lowest: null,
      highest: null,
      range: null,
      mean: null,
    });
  });
});
