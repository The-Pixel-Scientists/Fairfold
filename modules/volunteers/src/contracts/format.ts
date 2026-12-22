// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the console and the portal say time given, days and shift times, in
// the organisation's own time zone. Nothing here reads the device's zone: a
// shift starts when the organisation says it does, wherever it is read.

import { localAt } from '@pixel-scientists/domain/platform';

/** "3 March 2027". */
export const formatDay = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** The day a moment fell on: "3 March 2027". */
export const formatInstantDay = (instant: string, timeZone: string): string =>
  formatDay(localAt(timeZone, new Date(instant)).slice(0, 10));

/** "Wed 3 Mar 2027". A shift says its weekday, since that is how people remember it. */
const shiftDay = (instant: string, timeZone: string): string =>
  new Date(instant)
    .toLocaleDateString('en-GB', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    .replace(',', '');

/** "Wed 3 Mar 2027, 09:30 to 12:00", with the second day named where it ends on another. */
export function formatShift(
  shift: Readonly<{ startsAt: string; endsAt: string }>,
  timeZone: string,
): string {
  const [starts, ends] = [shift.startsAt, shift.endsAt].map((at) =>
    localAt(timeZone, new Date(at)),
  );
  const time = (value = '') => value.slice(11);
  const last =
    starts?.slice(0, 10) === ends?.slice(0, 10)
      ? time(ends)
      : `${shiftDay(shift.endsAt, timeZone)}, ${time(ends)}`;
  return `${shiftDay(shift.startsAt, timeZone)}, ${time(starts)} to ${last}`;
}

const counted = (n: number, one: string): string =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : `${one}s`}`;

/** Time given: "2 hours 30 minutes", "45 minutes", "1,204 hours". */
export function hoursText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return counted(rest, 'minute');
  return rest === 0
    ? counted(hours, 'hour')
    : `${counted(hours, 'hour')} ${counted(rest, 'minute')}`;
}

/** Time given for a figure, to the nearest hour: "1,204 hours", and "Under an hour" below one. */
export function wholeHours(minutes: number): string {
  if (minutes === 0) return '0 hours';
  if (minutes < 60) return 'Under an hour';
  return counted(Math.round(minutes / 60), 'hour');
}

/** Hours and minutes typed in two boxes, as minutes; null when either is not a whole number. */
export function minutesOf(hours: string, minutes: string): number | null {
  const [h, m] = [hours, minutes].map((text) => (text.trim() === '' ? 0 : Number(text.trim())));
  if (h === undefined || m === undefined || !Number.isInteger(h) || !Number.isInteger(m)) {
    return null;
  }
  return h < 0 || m < 0 || m > 59 ? null : h * 60 + m;
}
