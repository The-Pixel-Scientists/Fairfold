// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Times as docs/CONTENT-STYLE.md writes them ("2 February 2027 at 9am"). The
// API holds UTC; people enter and read the funder's own time zone, which
// each function takes, and UK time where none is given.

import { momentWords, wallClock } from '@pixel-scientists/domain/platform';

const ZONE = 'Europe/London';
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** How far the zone is ahead of UTC at that moment, in milliseconds; negative when it is behind. */
function offsetAt(utcMs: number, zone: string): number {
  return (
    Date.parse(`${wallClock(utcMs, zone).slice(0, 16)}Z`) - Math.floor(utcMs / 60_000) * 60_000
  );
}

/** "2 February 2027 at 9am", in the funder's zone. */
export function formatMoment(iso: string, zone: string = ZONE): string {
  const { day, time } = momentWords(Date.parse(iso), zone);
  return `${day} at ${time}`;
}

/** What a date and time box holds for a UTC moment: `2027-02-02T09:00` in the funder's zone. Empty for none. */
export function toUkInput(iso: string | null, zone: string = ZONE): string {
  return iso === null ? '' : wallClock(Date.parse(iso), zone).slice(0, 16);
}

/**
 * The UTC moment for a time typed in the funder's zone, as the API takes it, or null
 * for text that is not a date and time. A time the clocks skip is read as an
 * hour later; one they repeat, as the first of the two.
 */
export function fromUkInput(local: string, zone: string = ZONE): string | null {
  const match = LOCAL.exec(local);
  if (match === null) return null;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = match
    .slice(1)
    .map((part) => Number(part || 0));
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const guess = asUtc - offsetAt(asUtc, zone);
  const utc = asUtc - offsetAt(guess, zone);
  return new Date(utc).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
