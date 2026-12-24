// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the console and the portal say days, times, money and lengths.

import {
  currencySchema,
  formatClock,
  formatDay,
  formatMoney,
  formatNumber,
  momentWords,
} from '@pixel-scientists/domain/platform';

export { formatDay };

/** "£96.00", or "Free". */
export function formatPrice(amountMinor: number, currency: string): string {
  if (amountMinor === 0) return 'Free';
  const known = currencySchema.safeParse(currency);
  return known.success
    ? formatMoney({ amountMinor, currency: known.data })
    : `${formatNumber(amountMinor / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

/** "a year", "for 6 months" or "for life". */
export function formatLength(months: number | null): string {
  if (months === null) return 'for life';
  if (months === 12) return 'a year';
  if (months % 12 === 0) return `for ${String(months / 12)} years`;
  return months === 1 ? 'a month' : `for ${String(months)} months`;
}

/** "£96.00 a year", "Free, for life". */
export const formatGradePrice = (
  { priceMinor, months }: Readonly<{ priceMinor: number; months: number | null }>,
  currency: string,
): string =>
  `${formatPrice(priceMinor, currency)}${priceMinor === 0 ? ',' : ''} ${formatLength(months)}`;

/** "09:30" on the form, as "9:30am" or "09:30". */
const clock = (time: string): string => {
  const [hours, minutes] = time.split(':').map(Number);
  return formatClock(hours ?? 0, minutes ?? 0);
};

/** "3 March 2027, 9:30am to 11am", or the days it runs over. */
export function formatWhen({
  startsOn,
  endsOn,
  startsTime,
  endsTime,
}: Readonly<{
  startsOn: string;
  endsOn: string | null;
  startsTime: string | null;
  endsTime: string | null;
}>): string {
  const days =
    endsOn === null || endsOn === startsOn
      ? formatDay(startsOn)
      : `${formatDay(startsOn)} to ${formatDay(endsOn)}`;
  if (startsTime === null) return days;
  return `${days}, ${clock(startsTime)}${endsTime === null ? '' : ` to ${clock(endsTime)}`}`;
}

/** "12.5 hours", or "12.5" where the organisation has no word for what it counts. */
export const formatAmount = (amount: number, unit: string): string =>
  `${formatNumber(amount, { maximumFractionDigits: 2 })}${unit === '' ? '' : ` ${unit}`}`;

/** "2026", or "2026 to 2027" for a development year that starts part way through one. */
export function formatDevelopmentYear(startsOn: string, endsOn: string): string {
  const [from, to] = [startsOn.slice(0, 4), endsOn.slice(0, 4)];
  return from === to ? from : `${from} to ${to}`;
}

/** The day a moment fell on: "3 March 2027". */
export const formatInstantDay = (instant: string, timeZone: string): string =>
  momentWords(new Date(instant), timeZone).day;
