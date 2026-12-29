// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a rating looks everywhere (ADR 0126): a shape of its own, its colour
// and its word. The shapes differ, so a rating reads the same in black and
// white, on paper and to somebody who cannot tell the colours apart.

import { ratingWords } from '../../contracts/index.ts';
import type { Rating } from '../../contracts/index.ts';
import type { Shown } from './words.ts';

export const ratingName = (rating: Shown): string =>
  rating === 'none' ? 'Not rated' : ratingWords[rating].name;

const shapes = {
  red: <rect x="2" y="2" width="12" height="12" rx="1.5" className="fill-(--rating-red)" />,
  amber: (
    <path
      d="M8 2.2 14.6 13.6H1.4z"
      strokeLinejoin="round"
      strokeWidth="1.2"
      className="fill-(--rating-amber) stroke-(--rating-amber)"
    />
  ),
  green: <circle cx="8" cy="8" r="6.4" className="fill-(--rating-green)" />,
  none: (
    <circle
      cx="8"
      cy="8"
      r="5.6"
      fill="none"
      strokeWidth="1.6"
      strokeDasharray="2.6 2"
      className="stroke-edge"
    />
  ),
} as const;

/** The shape alone, for beside words that say the rating. */
export function RatingMark({ rating }: { rating: Shown }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      className="inline-block shrink-0 forced-color-adjust-none print:[print-color-adjust:exact]"
    >
      {shapes[rating]}
    </svg>
  );
}

/** A rating: its shape and its word. Null is one with nothing to go on. */
export function RatingTag({ rating, byHand = false }: { rating: Rating | null; byHand?: boolean }) {
  const shown = rating ?? 'none';
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <RatingMark rating={shown} />
      <span className={rating === null ? 'text-muted' : 'font-medium text-ink'}>
        {ratingName(shown)}
      </span>
      {byHand && <span className="text-sm text-muted">set by hand</span>}
    </span>
  );
}

/** What each shape means, for above a table that shows them without their words. */
export function RatingKey({ none = false }: { none?: boolean }) {
  return (
    <ul role="list" className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
      {(['red', 'amber', 'green'] as const).map((rating) => (
        <li key={rating} className="inline-flex items-center gap-1.5">
          <RatingMark rating={rating} />
          <span>
            <span className="font-medium text-ink">{ratingWords[rating].name}</span>{' '}
            {ratingWords[rating].means.toLowerCase()}
          </span>
        </li>
      ))}
      {none && (
        <li className="inline-flex items-center gap-1.5">
          <RatingMark rating="none" />
          <span>
            <span className="font-medium text-ink">Not rated</span> nothing to check yet
          </span>
        </li>
      )}
    </ul>
  );
}
