// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, times and amounts as the content style guide writes them
// (docs/CONTENT-STYLE.md): "5pm on 2 November 2026, UK time" and "£5,000 to £25,000".

import {
  dateFormatOf,
  formatMoney,
  formatDay,
  localWords,
  momentWords,
} from '@pixel-scientists/domain/platform';
import type { Money } from '@pixel-scientists/domain/platform';
import { zoneWords } from '@pixel-scientists/ui';

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * A closing time, which is local to its time zone, in words: "5pm on 2 November
 * 2026, UK time". Midday is "midday", and midnight is the end of the day before,
 * so nobody reads it as the start of the next. A time that cannot be read is
 * shown as it came.
 */
export function closingTime(closesAt: string, timeZone: string): string {
  const [local] = LOCAL_TIME.exec(closesAt) ?? [];
  return local === undefined ? closesAt : closingWords(local, zoneWords(timeZone), ', ');
}

/** "5pm on 2 November 2026", then its zone after `mark`, for a local time such as `2026-11-02T17:00`. */
export function closingWords(local: string, zone: string, mark: string, end = ''): string {
  const time = local.slice(11, 16);
  if (time === '00:00') {
    const before = new Date(Date.parse(`${local.slice(0, 10)}T00:00:00Z`) - 86_400_000);
    return `midnight at the end of ${formatDay(before.toISOString().slice(0, 10))}${mark}${zone}${end}`;
  }
  const words = localWords(local);
  return `${time === '12:00' ? 'midday' : (words?.time ?? '')} on ${words?.day ?? ''}${mark}${zone}${end}`;
}

interface Closing {
  closesAt?: string | undefined;
  round: { closesAt: string; timeZone: string };
}

/** When this application closes, in words. The server's time for it, not the round's, when it sends one. */
export function deadlineOf({ closesAt, round }: Closing): string {
  return closingTime(closesAt ?? round.closesAt, round.timeZone);
}

/** Whether the application closes later than its round does, which is the only thing said about an extension. */
export function hasMoreTime({ closesAt, round }: Closing): boolean {
  return closesAt !== undefined && closesAt > round.closesAt;
}

/**
 * A moment the API sent as an ISO time, in the funder's time zone whatever the
 * device says: "1 March 2027 at 2:14pm, UK time". UK time where no zone is given.
 */
export function ukTimeOf(iso: string, timeZone = 'Europe/London'): string {
  const { day, time } = momentWords(new Date(iso), timeZone);
  return `${day} at ${time}, ${zoneWords(timeZone)}`;
}

/** The lowest and highest award a round makes: "£5,000 to £25,000", or one amount when they match. */
export function awardRange(minimum: Money, maximum: Money): string {
  return minimum.amountMinor === maximum.amountMinor
    ? formatMoney(minimum)
    : `${formatMoney(minimum)} to ${formatMoney(maximum)}`;
}

/** A moment the API sent as an ISO time, as a date: "1 March 2027". */
export function dateOf(iso: string): string {
  return dateFormatOf({ dateStyle: 'long' }).format(Date.parse(iso));
}

/** A moment the API sent as an ISO time, with the time of day: "1 March 2027 at 2:14pm". */
export function dateAndTimeOf(iso: string): string {
  const { day, time } = momentWords(new Date(iso));
  return `${day} at ${time}`;
}
