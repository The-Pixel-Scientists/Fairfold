// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Times typed in a form are in the organisation's zone, and are sent as an
// instant.

import { wallClock } from '@pixel-scientists/domain/platform';

/** A `datetime-local` value, such as 2026-12-07T09:30, as an instant in the zone; null if it is not one. */
export function instantIn(local: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const wall = Date.parse(`${local}:00Z`);
  if (Number.isNaN(wall)) return null;
  const offset = (at: number) => Date.parse(`${localAt(timeZone, new Date(at))}:00Z`) - at;
  const first = wall - offset(wall);
  return new Date(wall - offset(first)).toISOString();
}

/** A moment as a `datetime-local` value in the zone, now when none is given. */
export const localAt = (timeZone: string, moment = new Date()): string =>
  wallClock(moment, timeZone).slice(0, 16);
