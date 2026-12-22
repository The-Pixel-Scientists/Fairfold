// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a scheduled report next falls due: the first time after a moment
// that its weekday or day of the month, at its hour, comes round on the
// funder's clock. An hour a clock change skips moves on to the next that
// exists; one it repeats is sent once, at the first.

import { wallClock } from '@pixel-scientists/domain/platform';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The wall clock in `zone` at `at`, read as if it were UTC. */
const clockAt = (at: Date, zone: string): number => Date.parse(`${wallClock(at, zone)}Z`);

/** The first instant whose wall clock in `zone` reads `wall` or, where the clock skips it, just after. */
function fromWallClock(wall: number, zone: string): Date {
  const guess = wall - (clockAt(new Date(wall), zone) - wall);
  const at = wall - (clockAt(new Date(guess), zone) - guess);
  // In a repeated hour, the earlier of the two.
  const earlier = at - HOUR_MS;
  return new Date(clockAt(new Date(earlier), zone) === wall ? earlier : at);
}

export interface ScheduleTiming {
  readonly frequency: 'weekly' | 'monthly';
  readonly day: number;
  readonly hour: number;
}

/** The next time `timing` falls due in `zone`, strictly after `after`. */
export function nextSendAt(timing: ScheduleTiming, zone: string, after: Date): Date {
  const today = new Date(clockAt(after, zone));
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  // Every monthly day comes round within 31 days, every weekday within 7.
  for (let offset = 0; offset <= 32; offset++) {
    const date = new Date(start + offset * DAY_MS);
    const matches =
      timing.frequency === 'weekly'
        ? (date.getUTCDay() || 7) === timing.day
        : date.getUTCDate() === timing.day;
    if (!matches) continue;
    const due = fromWallClock(date.getTime() + timing.hour * HOUR_MS, zone);
    if (due > after) return due;
  }
  throw new Error('A schedule always falls due within 32 days.');
}
