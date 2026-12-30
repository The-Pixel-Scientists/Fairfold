// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, times and amounts as docs/CONTENT-STYLE.md writes them: "1 April
// 2027", "5pm", "£25,000". A round's times are local to its time zone and
// carry no offset, so they are read from the text and never through a Date.

import { formatDay, localWords, momentWords, formatMoney } from '@pixel-scientists/domain/platform';
import type { Money } from '@pixel-scientists/domain/platform';

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** The parts of a round's `2027-02-02T09:00`, or null for text of any other form. */
export function splitLocal(local: string): { date: string; time: string } | null {
  return !LOCAL.test(local) ? null : { date: local.slice(0, 10), time: local.slice(11) };
}

/** "2 February 2027 at 9am" for `2027-02-02T09:00`. */
export function formatLocal(local: string): string {
  const words = LOCAL.test(local) ? localWords(local) : null;
  return words === null ? local : `${words.day} at ${words.time}`;
}

/** "2 February 2027" for `2027-02-02T09:00`. */
export function formatLocalDay(local: string): string {
  return LOCAL.test(local) ? formatDay(local) : local;
}

/** A moment such as a change was saved, in `timeZone` or the browser's own: "2 February 2027 at 9am". */
export function formatMoment(iso: string, timeZone?: string): string {
  const { day, time } = momentWords(new Date(iso), timeZone);
  return `${day} at ${time}`;
}

/** "£5,000 to £25,000". */
export function formatAwards(minimum: Money, maximum: Money): string {
  const smallest = formatMoney(minimum);
  const largest = formatMoney(maximum);
  return smallest === largest ? smallest : `${smallest} to ${largest}`;
}
