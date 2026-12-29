// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The shape of a red, amber or green rating (ADR 0126). The shapes differ, so
// a rating reads the same in black and white, on paper and to somebody who
// cannot tell the colours apart.

export type RatingShape = 'red' | 'amber' | 'green' | 'none';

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
export function RatingMark({ rating }: { rating: RatingShape }) {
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
