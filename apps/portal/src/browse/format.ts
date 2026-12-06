// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's opening and closing, as instants, in words in the funder's time zone
// whatever the device's is (docs/CONTENT-STYLE.md): "5pm on 14 January 2027 (UK time)".

import { zoneWords } from '@pixel-scientists/ui';

import { clock } from '../apply/format.ts';

const formats = new Map<string, Intl.DateTimeFormat>();

/** The format for a zone, made once. A zone this browser does not know is read as UK time. */
function partsIn(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (format === undefined) {
    const options = {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    } as const;
    try {
      format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone });
    } catch {
      format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'Europe/London' });
    }
    formats.set(timeZone, format);
  }
  return format;
}

const longDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * The moment in words. Midday is "midday", and midnight is the end of the day
 * before, so nobody reads it as the start of the next. UK time where no zone is given.
 */
export function ukMoment(iso: string, timeZone = 'Europe/London'): string {
  const zone = zoneWords(timeZone);
  const part = Object.fromEntries(
    partsIn(timeZone)
      .formatToParts(new Date(iso))
      .map(({ type, value }) => [type, Number(value)]),
  );
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0 } = part;
  if (hour === 0 && minute === 0) {
    return `midnight at the end of ${longDate.format(Date.UTC(year, month - 1, day - 1))} (${zone})`;
  }
  const time = hour === 12 && minute === 0 ? 'midday' : clock(hour, minute);
  return `${time} on ${longDate.format(Date.UTC(year, month - 1, day))} (${zone})`;
}
