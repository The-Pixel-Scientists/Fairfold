// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round opens and closes on the wall clock of the tenant's time zone, and
// the database keeps instants. The same local time is a different instant
// each side of a clock change, so the round's zone is recorded with it and
// local times are always read back in that zone.

import { wallClock } from '@pixel-scientists/domain/platform';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** What a clock in `zone` shows at `instant`, in the milliseconds it would be if the zone were UTC. */
const clockAt = (zone: string, instant: number): number =>
  Date.parse(`${wallClock(instant, zone).slice(0, 16)}Z`);

/**
 * The instant at which a clock in `zone` shows `local` (`2027-02-02T09:00`),
 * or null if it never does: a time the clocks skip going forward, or a date
 * that is not on the calendar. A time shown twice as the clocks go back is
 * the first of the two.
 */
export function instantAt(zone: string, local: string): Date | null {
  const wall = Date.parse(`${local}:00Z`);
  // No zone's clock is known in the first thousand years.
  if (local < '1000') return null;
  if (Number.isNaN(wall) || new Date(wall).toISOString().slice(0, 16) !== local) return null;
  // The zone's offset a day either side of the time holds on either side of any clock change.
  const offsets = [wall - DAY, wall + DAY].map((day) => clockAt(zone, day) - day);
  const shown = offsets
    .map((offset) => wall - offset)
    .filter((instant) => clockAt(zone, instant) === wall);
  return shown.length === 0 ? null : new Date(Math.min(...shown));
}

/** What a clock in `zone` shows at `instant`, as `2027-02-02T09:00`. */
export function localAt(zone: string, instant: Date): string {
  return new Date(clockAt(zone, instant.getTime())).toISOString().slice(0, 16);
}
