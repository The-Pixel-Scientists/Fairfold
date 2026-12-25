// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A members' event as a calendar takes it, from the button on the page and
// from a member's own calendar link (ADR 0093) alike.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import type { MyEvent } from './portal.ts';

/** `to` is the page it links to. */
export const memberEventEntry = (event: MyEvent, to: string): PathCalendarEntry => ({
  id: `member-event-${event.id}`,
  title: event.title,
  when: event,
  place: event.place,
  notes: event.joiningWords,
  to,
});
