// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a rating looks everywhere (ADR 0126): a shape of its own, its colour
// and its word. The shapes differ, so a rating reads the same in black and
// white, on paper and to somebody who cannot tell the colours apart.

import { RatingMark } from '@pixel-scientists/ui';

import { ratingWords } from '../../contracts/index.ts';
import type { Rating } from '../../contracts/index.ts';
import type { Shown } from './words.ts';

export { RatingMark };

export const ratingName = (rating: Shown): string =>
  rating === 'none' ? 'Not rated' : ratingWords[rating].name;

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
