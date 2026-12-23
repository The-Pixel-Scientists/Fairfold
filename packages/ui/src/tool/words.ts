// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Numbers, money and months as the tools' pages say them.

import {
  currencySchema,
  formatDay,
  formatMoney,
  formatNumber,
} from '@pixel-scientists/domain/platform';

export const count = (n: number): string => formatNumber(n);

/** "1 person", "24 people". */
export const counted = (n: number, one: string, other: string): string =>
  `${count(n)} ${n === 1 ? one : other}`;

export function money(amountMinor: number, currency: string): string {
  const known = currencySchema.safeParse(currency);
  return known.success ? formatMoney({ amountMinor, currency: known.data }) : count(amountMinor);
}

const month = (value: string, how: 'short' | 'long') =>
  formatDay(`${value}-01`, { month: how, ...(how === 'long' ? { year: 'numeric' } : {}) });

/** "Mar". */
export const shortMonth = (value: string): string => month(value, 'short');
/** "March 2027". */
export const longMonth = (value: string): string => month(value, 'long');

/** The month some months after another, both `YYYY-MM`. */
export function monthsAfter(value: string, by: number): string {
  const [year = 0, number = 1] = value.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

/** "42%", or `none` where there is nothing to take a share of. */
export const percent = (part: number, whole: number, none = 'No one yet'): string =>
  whole === 0 ? none : `${String(Math.round((part / whole) * 100))}%`;
