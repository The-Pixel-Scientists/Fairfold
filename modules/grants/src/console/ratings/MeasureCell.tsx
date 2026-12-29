// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import type { MeasureResult } from '../../contracts/index.ts';
import { grantsBehind } from './paths.ts';
import { RatingMark, ratingName } from './RatingTag.tsx';

/** The grants a figure comes from: every rated one, or those with something late, or with spending. */
export const behind = ({ measure }: MeasureResult, programmeId: string | null): string =>
  measure === 'on_track'
    ? grantsBehind({ status: 'live', sort: 'rating' }, programmeId)
    : grantsBehind({ measure }, programmeId);

/** Whether there is a list to open: nothing was late behind a figure of 100%. */
const opens = ({ measure, value }: MeasureResult) =>
  measure === 'on_track' || measure === 'spending' || value !== 100;

/** One measure: its rating and figure, what the figure is made of, and the one before it. */
export function MeasureCell({
  result,
  programmeId,
  large = false,
}: {
  result: MeasureResult;
  programmeId: string | null;
  large?: boolean;
}) {
  const { rating, value, words, before } = result;
  if (value === null) return <span className="block text-sm text-muted">{words}</span>;
  const figure = `${String(value)}%`;
  return (
    <span className="flex flex-col">
      <span
        className={
          large
            ? 'flex items-center gap-2 text-2xl font-semibold tracking-tight text-ink tabular-nums'
            : 'flex items-center gap-1.5 font-semibold text-ink tabular-nums'
        }
      >
        {rating !== null && (
          <>
            <RatingMark rating={rating} />
            <span className="sr-only">{ratingName(rating)}, </span>
          </>
        )}
        {opens(result) ? <Link to={behind(result, programmeId)}>{figure}</Link> : figure}
      </span>
      <span className="text-sm text-muted">{words}</span>
      {before !== null && (
        <span className="text-sm text-muted">
          {before.when}: {String(before.value)}%
        </span>
      )}
    </span>
  );
}
