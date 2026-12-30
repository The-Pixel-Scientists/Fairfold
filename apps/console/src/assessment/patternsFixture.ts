// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A stage's score patterns as the API would answer, for the console's unit
// tests and its browser specs: three reviewers, five applications each, one
// of whom marks low. Not part of the app.

import type {
  ApplicationPattern,
  Criterion,
  StagePatterns,
  Withheld,
} from '@pixel-scientists/grants/contracts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const round2 = (value: number) => Math.round(value * 100) / 100;
const mean = (values: readonly number[]) =>
  round2(values.reduce((sum, value) => sum + value, 0) / values.length);
const range = (values: readonly number[]) => round2(Math.max(...values) - Math.min(...values));

const criteria: Criterion[] = [
  { id: uuid(31), label: 'Need', guidance: '', weight: 1, scaleMin: 1, scaleMax: 5 },
  { id: uuid(32), label: 'Value for money', guidance: '', weight: 1, scaleMin: 1, scaleMax: 5 },
];
const reviewers = [
  { membershipId: uuid(11), name: 'Priya Shah', points: -0.4 },
  { membershipId: uuid(12), name: 'Tom Okafor', points: 0.8 },
  { membershipId: uuid(13), name: 'Hannah Lewis', points: -0.4 },
];

/** Each application's scores: a pair for each of its reviewers, by their place above. */
const given: readonly { name: string; scores: Readonly<Record<number, [number, number]>> }[] = [
  { name: 'Harbourside Youth Project', scores: { 0: [5, 4], 1: [4, 3] } },
  { name: 'Millbrook Allotment Society', scores: { 1: [3, 3], 2: [4, 4] } },
  { name: 'Northfield Lunch Club', scores: { 0: [4, 4], 2: [4, 3] } },
  { name: 'Riverside Repair Cafe', scores: { 0: [5, 3], 1: [1, 2], 2: [3, 3] } },
  { name: 'Eastgate Music Trust', scores: { 0: [2, 2], 1: [1, 1], 2: [2, 3] } },
];

/** Each application with its place by both means, 1 for the highest. No two here are level. */
const placed = <T extends { mean: number; adjustedMean: number }>(rows: readonly T[]) =>
  rows.map((row) => ({
    ...row,
    place: 1 + rows.filter((other) => other.mean > row.mean).length,
    adjustedPlace: 1 + rows.filter((other) => other.adjustedMean > row.adjustedMean).length,
  }));

export function stagePatterns(
  stage: { id: string; name: string },
  change: Partial<StagePatterns> = {},
): StagePatterns {
  return {
    stage,
    adjusting: false,
    enough: true,
    tooMany: false,
    needs: { reviewers: 3, shared: 5, most: 150 },
    groups: 1,
    sameForAll: false,
    scale: { min: 1, max: 5 },
    criteria,
    reviewers: reviewers.map(({ points, ...reviewer }) => ({
      reviewer,
      reviews: 5,
      shared: 5,
      difference: points > 0 ? -1.2 : 0.6,
      adjustment: points,
    })),
    applications: placed(
      given.map(({ name, scores }, index) => {
        const pairs = Object.entries(scores).map(([place, pair]) => ({
          place: Number(place),
          pair,
        }));
        const reviews = pairs.map(({ place, pair }) => ({
          membershipId: reviewers[place]?.membershipId ?? uuid(0),
          total: mean(pair),
          adjusted: round2(mean(pair) + (reviewers[place]?.points ?? 0)),
        }));
        return {
          submissionId: uuid(101 + index),
          organisation: { id: uuid(201 + index), name },
          assigned: pairs.length,
          submitted: pairs.length,
          waitingFor: [],
          criteria: criteria.map(({ id }, at) => {
            const marks = pairs.map(({ pair }) => pair[at] ?? 1);
            return {
              criterionId: id,
              mean: mean(marks),
              lowest: Math.min(...marks),
              highest: Math.max(...marks),
            };
          }),
          reviews,
          mean: mean(reviews.map(({ total }) => total)),
          adjustedMean: mean(reviews.map(({ adjusted }) => adjusted)),
          range: range(reviews.map(({ total }) => total)),
          adjustedRange: range(reviews.map(({ adjusted }) => adjusted)),
        };
      }),
    ),
    ...change,
  };
}

/** An application whose scores are kept from the reader. */
export const keptBack = (
  application: ApplicationPattern,
  withheld: Withheld,
): ApplicationPattern => ({
  ...application,
  withheld,
  criteria: [],
  reviews: [],
  mean: null,
  adjustedMean: null,
  range: null,
  adjustedRange: null,
  place: null,
  adjustedPlace: null,
});

/** The same stage before it has enough scores for an adjustment. */
export const tooFew = (stage: { id: string; name: string }): StagePatterns => {
  const whole = stagePatterns(stage);
  return {
    ...whole,
    enough: false,
    reviewers: whole.reviewers.map((row) => ({ ...row, shared: 2, adjustment: null })),
    applications: whole.applications.map((row) => ({
      ...row,
      reviews: row.reviews.map((review) => ({ ...review, adjusted: null })),
      adjustedMean: null,
      adjustedRange: null,
      adjustedPlace: null,
    })),
  };
};

/** The same stage where the second reviewer gave everything a 3, with their review of the second application still to come. */
export const onLittle = (stage: { id: string; name: string }): StagePatterns => {
  const whole = stagePatterns(stage);
  const level = whole.reviewers[1]?.reviewer.membershipId ?? '';
  return {
    ...whole,
    applications: whole.applications.map((row, index) => {
      const reviews = row.reviews.map((review) =>
        review.membershipId === level ? { ...review, total: 3 } : review,
      );
      return index === 1
        ? {
            ...row,
            submitted: row.submitted - 1,
            waitingFor: [level],
            reviews: reviews.filter(({ membershipId }) => membershipId !== level),
          }
        : { ...row, reviews };
    }),
  };
};
