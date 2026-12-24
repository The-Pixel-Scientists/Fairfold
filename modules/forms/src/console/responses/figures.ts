// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Counts, shares and sums as the responses page writes them.

import { formatMoney, formatNumber } from '@pixel-scientists/domain/platform';

import type { QuestionSummary } from '../../contracts/index.ts';

/** A whole percentage. */
export const share = (count: number, of: number) => (of === 0 ? 0 : Math.round((count / of) * 100));

export const plural = (count: number, one: string, other: string) =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

/** How a question's numbers read: money in its currency, anything else to two places. */
export const numberWords =
  ({ currency }: Pick<QuestionSummary, 'currency'>) =>
  (value: number): string =>
    currency === null
      ? formatNumber(value, { maximumFractionDigits: 2 })
      : formatMoney({ amountMinor: Math.round(value), currency });
