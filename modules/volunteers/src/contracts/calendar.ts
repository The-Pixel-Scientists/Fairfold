// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A shift as a calendar takes it, from the button on the page and from a
// member's own calendar link (ADR 0093) alike.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import type { MyShift } from './portal.ts';

/** `to` is the page it links to. */
export const shiftEntry = (
  shift: Pick<MyShift, 'id' | 'role' | 'startsAt' | 'endsAt' | 'place' | 'note'>,
  to: string,
): PathCalendarEntry => ({
  id: `shift-${shift.id}`,
  title: `Volunteering: ${shift.role.title}`,
  when: { startsAt: shift.startsAt, endsAt: shift.endsAt },
  place: shift.place,
  notes: shift.note,
  to,
});
