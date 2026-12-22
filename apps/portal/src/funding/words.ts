// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';

const longDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01`, or the day a moment falls on, as "1 April 2026". */
export const dayWords = (date: string): string =>
  longDate.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));

/** The funder's year: "2026" when it starts in January, and otherwise "April 2026 to March 2027". */
export function yearWords(year: number, startMonth: number): string {
  if (startMonth === 1) return String(year);
  const month = (at: number) =>
    new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
      Date.UTC(2000, at - 1, 1),
    );
  return `${month(startMonth)} ${String(year)} to ${month(startMonth - 1)} ${String(year + 1)}`;
}

/** An amount in words, or null where none is given or its currency is not one Fairfold knows. */
export const amountWords = (amountMinor: number | null, currency: string | null): string | null =>
  amountMinor === null || currency === null || !isCurrency(currency)
    ? null
    : formatMoney({ amountMinor, currency });

export const counted = (count: number, one: string, other: string): string =>
  `${count.toLocaleString('en-GB')} ${count === 1 ? one : other}`;
