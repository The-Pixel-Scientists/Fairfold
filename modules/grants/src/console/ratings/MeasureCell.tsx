// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import { scorecardMeasures } from '../../contracts/index.ts';
import type { MeasureResult } from '../../contracts/index.ts';
import { useGrantsBehind } from './paths.ts';
import { RatingMark, ratingName } from './RatingTag.tsx';

/** The grants a figure comes from: every rated one, or those with something late, or with spending. */
const behind = ({ measure }: MeasureResult) =>
  measure === 'on_track' ? ({ status: 'live', sort: 'rating' } as const) : { measure };

/** Whether there is a list to open: nothing was late behind a figure of 100%. */
const opens = ({ measure, value }: MeasureResult) =>
  measure === 'on_track' || measure === 'spending' || value !== 100;

/** One measure: its rating and figure, what the figure is made of, and the one before it. */
export function MeasureCell({
  result,
  programmeId,
  programme,
  large = false,
}: {
  result: MeasureResult;
  programmeId: string | null;
  /** Whose figure it is, in the link's name: a figure alone says nothing in a list of links. */
  programme: string;
  large?: boolean;
}) {
  const { rating, value, words, before } = result;
  const grantsBehind = useGrantsBehind();
  if (value === null) return <span className="block text-sm text-muted">{words}</span>;
  const figure = `${String(value)}%`;
  const to = opens(result) ? grantsBehind(behind(result), programmeId) : null;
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
        {to === null ? (
          figure
        ) : (
          <Link to={to}>
            {figure}
            <span className="sr-only">
              , {scorecardMeasures[result.measure].short}, {programme}
            </span>
          </Link>
        )}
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
