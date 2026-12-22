// SPDX-License-Identifier: AGPL-3.0-or-later

import { momentWords } from '@pixel-scientists/domain/platform';

const DEFAULT_ZONE = 'Europe/London';

/**
 * `2027-01-20T15:20:00.000Z` as "20 January 2027, 3:20pm", on the wall clock
 * of `timeZone`: the funder's, or UK time where none is given.
 */
export function formatUkTime(iso: string, timeZone: string = DEFAULT_ZONE): string {
  const { day, time } = momentWords(new Date(iso), timeZone, undefined, true);
  return `${day}, ${time}`;
}

/**
 * What to call a time zone after a time: "UK time" for Europe/London, and
 * the zone's own name otherwise, as "Europe/Dublin time".
 */
export function zoneWords(timeZone: string = DEFAULT_ZONE): string {
  return timeZone === DEFAULT_ZONE ? 'UK time' : `${timeZone.replaceAll('_', ' ')} time`;
}
