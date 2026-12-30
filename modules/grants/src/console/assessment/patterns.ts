// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the score patterns page works out from the server's answer: changes of
// place, the cells of its two heat maps, and the words for a difference.
// The server has already done every sum on the scores themselves.

import type { HeatCell } from '@pixel-scientists/ui';

import type { ApplicationPattern, StagePatterns } from '../../contracts/index.ts';
import { formatInLine, nameOf } from './words.ts';

/** Whether scores are read as each reviewer gave them, or adjusted. */
export type Reading = 'given' | 'adjusted';

/** The applications with a submitted review, highest mean as given first; those hidden from the reader last. */
export const reviewedIn = ({ applications }: StagePatterns): ApplicationPattern[] =>
  applications
    .filter(({ submitted }) => submitted > 0)
    .sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity) || 0);

export interface PlacedApplication {
  application: ApplicationPattern;
  mean: number;
  adjusted: number;
  place: number;
  adjustedPlace: number;
}

/** Every application the reader can see, with its place as given and adjusted. Empty when nothing is adjusted. */
export function placedIn(stage: StagePatterns): PlacedApplication[] {
  return reviewedIn(stage).flatMap((application) => {
    const { mean, adjustedMean: adjusted, place, adjustedPlace } = application;
    return mean === null || adjusted === null || place === null || adjustedPlace === null
      ? []
      : [{ application, mean, adjusted, place, adjustedPlace }];
  });
}

/** "Up 2 places", "Down 1 place", "No change". */
export function moveWords({
  place,
  adjustedPlace,
}: Pick<PlacedApplication, 'place' | 'adjustedPlace'>): string {
  const moved = place - adjustedPlace;
  if (moved === 0) return 'No change';
  const by = Math.abs(moved);
  return `${moved > 0 ? 'Up' : 'Down'} ${String(by)} ${by === 1 ? 'place' : 'places'}`;
}

/** What is done to a reviewer's totals: "0.55 added", "0.63 taken off". */
export const adjustmentWords = (points: number): string =>
  points === 0
    ? 'Nothing to add'
    : `${formatInLine(Math.abs(points))} ${points > 0 ? 'added' : 'taken off'}`;

/** How a reviewer's totals compare with the others': "0.72 higher", "0.50 lower". */
export const differenceWords = (points: number): string =>
  points === 0
    ? 'The same'
    : `${formatInLine(Math.abs(points))} ${points > 0 ? 'higher' : 'lower'}`;

/** Whether reviewers are more than half a criterion's scale apart, and by more than a single point. */
export const isApart = (
  { lowest, highest }: { lowest: number; highest: number },
  { scaleMin, scaleMax }: { scaleMin: number; scaleMax: number },
): boolean => highest - lowest >= 2 && (highest - lowest) * 2 > scaleMax - scaleMin;

/** How many scores on a criterion are far enough apart to talk through. */
export const apartIn = (stage: StagePatterns): number =>
  stage.applications.reduce(
    (count, application) =>
      count +
      stage.criteria.filter((criterion) => {
        const found = application.criteria.find((item) => item.criterionId === criterion.id);
        return found !== undefined && isApart(found, criterion);
      }).length,
    0,
  );

/** Whether a reviewer gave the same total to every application, and to enough of them for that to say something. */
export function isLevel({ applications }: StagePatterns, membershipId: string): boolean {
  const totals = applications.flatMap(({ reviews }) =>
    reviews.filter((review) => review.membershipId === membershipId).map(({ total }) => total),
  );
  return totals.length >= 3 && new Set(totals).size === 1;
}

const HIDDEN: HeatCell = { value: null, text: 'Hidden' };
const empty = (name: string): HeatCell => ({ value: null, text: '–', name });
const figure = (value: number | null): HeatCell =>
  value === null ? empty('None') : { value, text: formatInLine(value) };

/** One application's row of the first heat map: its mean on each criterion, then its mean total. */
export function criterionCells(
  { criteria }: StagePatterns,
  application: ApplicationPattern,
): HeatCell[] {
  if (application.withheld) return [...criteria.map(() => HIDDEN), HIDDEN];
  return [
    ...criteria.map((criterion): HeatCell => {
      const found = application.criteria.find((item) => item.criterionId === criterion.id);
      if (found === undefined) return empty('Not scored');
      const text = formatInLine(found.mean);
      const { lowest, highest } = found;
      return {
        // As a share of the criterion's own scale, so that a colour means the same in every column.
        value: (found.mean - criterion.scaleMin) / (criterion.scaleMax - criterion.scaleMin),
        text,
        ...(lowest === highest ? {} : { detail: `${String(lowest)} to ${String(highest)}` }),
        marked: isApart(found, criterion),
      };
    }),
    figure(application.mean),
  ];
}

/** One application's row of the second heat map: each reviewer's total, coloured by how far it is from the application's mean. */
export function reviewerCells(
  { reviewers }: StagePatterns,
  application: ApplicationPattern,
  reading: Reading,
): HeatCell[] {
  if (application.withheld) return [...reviewers.map(() => HIDDEN), HIDDEN, HIDDEN];
  const mean = (reading === 'adjusted' ? application.adjustedMean : application.mean) ?? 0;
  const read = (review: ApplicationPattern['reviews'][number]) =>
    reading === 'adjusted' ? (review.adjusted ?? review.total) : review.total;
  return [
    ...reviewers.map(({ reviewer }): HeatCell => {
      const review = application.reviews.find(
        (item) => item.membershipId === reviewer.membershipId,
      );
      if (review === undefined) {
        const name = nameOf(reviewer.name);
        return application.waitingFor.includes(reviewer.membershipId)
          ? { ...empty(`Not submitted yet by ${name}`), text: 'Not yet' }
          : empty(`Not reviewed by ${name}`);
      }
      const total = read(review);
      return {
        // An application with one review has nothing to be near or far from.
        value: application.reviews.length < 2 ? 0 : total - mean,
        text: formatInLine(total),
        // What they gave is never out of sight.
        ...(reading === 'adjusted' ? { detail: `gave ${formatInLine(review.total)}` } : {}),
      };
    }),
    reading === 'adjusted' && application.mean !== null
      ? { ...figure(mean), detail: `${formatInLine(application.mean)} as given` }
      : figure(application.mean),
    application.reviews.length < 2
      ? empty('One review')
      : figure(reading === 'adjusted' ? application.adjustedRange : application.range),
  ];
}
