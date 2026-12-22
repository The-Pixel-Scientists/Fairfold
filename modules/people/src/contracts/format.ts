// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the console and the portal say days, times and pay. Times are in the
// organisation's own zone, wherever they are read: a job closes, and an
// interview starts, when the organisation says it does.

import {
  currencySchema,
  dateFormatOf,
  formatDay,
  formatMoney,
  formatNumber,
  momentWords,
} from '@pixel-scientists/domain/platform';

import type { SalaryPeriod } from './vacancies.ts';

export { formatDay };

/** The day a moment fell on: "3 March 2027". */
export const formatInstantDay = (instant: string, timeZone: string): string =>
  momentWords(new Date(instant), timeZone).day;

/** "Wed 3 Mar 2027". */
const weekday = (instant: string, timeZone: string): string =>
  dateFormatOf({
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(instant));

const clock = (instant: string, timeZone: string): string =>
  momentWords(new Date(instant), timeZone).time;

/** "Wed 3 Mar 2027, 5pm". */
export const formatInstant = (instant: string, timeZone: string): string =>
  `${weekday(instant, timeZone)}, ${clock(instant, timeZone)}`;

/** "Wed 3 Mar 2027, 9:30am to 10:15am". */
export const formatInterview = (
  slot: Readonly<{ startsAt: string; endsAt: string }>,
  timeZone: string,
): string => `${formatInstant(slot.startsAt, timeZone)} to ${clock(slot.endsAt, timeZone)}`;

const money = (amountMinor: number, currency: string): string => {
  const known = currencySchema.safeParse(currency);
  return known.success
    ? formatMoney({ amountMinor, currency: known.data })
    : formatNumber(amountMinor);
};

/** "£28,000.00 a year". */
export const formatPay = (amountMinor: number, currency: string, per: SalaryPeriod): string =>
  `${money(amountMinor, currency)} ${per === 'hour' ? 'an' : 'a'} ${per}`;

/** "£28,000.00 to £31,000.00 a year", or empty where the job gives no figure. */
export function formatSalary({
  salaryFromMinor: from,
  salaryToMinor: to,
  salaryPer: per,
  currency,
}: Readonly<{
  salaryFromMinor: number | null;
  salaryToMinor: number | null;
  salaryPer: SalaryPeriod;
  currency: string;
}>): string {
  if (from !== null && to !== null && from !== to) {
    return `${money(from, currency)} to ${formatPay(to, currency, per)}`;
  }
  if (from !== null) return `${to === null ? 'From ' : ''}${formatPay(from, currency, per)}`;
  return to === null ? '' : `Up to ${formatPay(to, currency, per)}`;
}
