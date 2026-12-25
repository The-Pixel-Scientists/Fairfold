// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A meeting as a calendar takes it, from the button on the page and from a
// trustee's own calendar link (ADR 0093) alike.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import type { TrusteeMeetingRow } from './trustees.ts';

/** `to` is the page it links to. */
export const meetingEntry = (
  meeting: Pick<TrusteeMeetingRow, 'id' | 'title' | 'heldOn' | 'location'> & {
    readonly board: Pick<TrusteeMeetingRow['board'], 'name'>;
  },
  to: string,
): PathCalendarEntry => ({
  id: `meeting-${meeting.id}`,
  title: `${meeting.board.name}: ${meeting.title}`,
  when: { startsOn: meeting.heldOn },
  place: meeting.location,
  to,
});
