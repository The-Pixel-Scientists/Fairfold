// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, amounts and choices in the words the screens use.

import {
  currencyOf,
  formatDay,
  formatMoney,
  formatNumber,
  isCurrency,
  minorDigitsOf,
} from '@pixel-scientists/domain/platform';

import type { Dimension, LeftOutReason, LoadFailure } from '../contracts/index.ts';

/** `2026-04-01`, or a time on that day, as "1 April 2026", in the country's way of writing it. */
export { formatDay };

export const money = (amountMinor: number, currency: string): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** "£1.2m", for a tile or a bar with no room for every digit. */
export function shortMoney(amountMinor: number, currency: string): string {
  const known = isCurrency(currency) ? currency : 'GBP';
  return formatNumber(amountMinor / 10 ** minorDigitsOf(currencyOf(known)), {
    style: 'currency',
    currency: known,
    notation: 'compact',
    maximumSignificantDigits: 3,
  }).replace(/K$/, 'k');
}

export const number = (value: number): string => formatNumber(value);

export const count = (value: number, one: string, other = `${one}s`): string =>
  `${number(value)} ${value === 1 ? one : other}`;

/** "2025/26", or "2022/23 to 2026/27". */
export const span = (from: { name: string }, to: { name: string }): string =>
  from.name === to.name ? from.name : `${from.name} to ${to.name}`;

export const dimensionWords = {
  place: { tab: 'Place', one: 'Place', many: 'places' },
  theme: { tab: 'Theme', one: 'Theme', many: 'themes' },
  funder: { tab: 'Funder', one: 'Funder', many: 'funders' },
  size: { tab: 'Size', one: 'Size of grant', many: 'sizes' },
  year: { tab: 'Year', one: 'Year', many: 'years' },
} as const satisfies Record<Dimension, { tab: string; one: string; many: string }>;

export const failureWords = {
  unavailable: 'The site did not answer, or answered with an error.',
  refused: 'The site sent something that is not the file, or sent us to another address.',
  unreadable: 'The file could not be read. It may have been cut short.',
  too_large: 'The file is larger than Fairfold reads.',
  too_few: 'The new file had far fewer grants than the last, so it was not used.',
} as const satisfies Record<LoadFailure, string>;

export const leftOutWords = {
  no_id: 'No id',
  no_funder: 'No funder named',
  no_date: 'No award date',
  no_amount: 'No amount, or no currency',
  too_old: 'Older than the first date kept',
} as const satisfies Record<LeftOutReason, string>;

/** A financial year without its century, as five full ones do not fit under a chart on a phone. */
export const shortYear = (name: string): string => name.replace(/^20(\d\d\/\d\d)$/, '$1');
