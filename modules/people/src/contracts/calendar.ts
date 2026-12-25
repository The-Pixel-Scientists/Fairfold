// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An interview as a calendar takes it, from the button on the page and from
// a member's own calendar link (ADR 0093) alike: the candidate's own, and
// the panel's, which never says who the candidate is.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import type { Slot } from './interviews.ts';
import type { MySlot } from './portal.ts';

type Time = Pick<MySlot, 'id' | 'startsAt' | 'endsAt' | 'place'>;

const entry = ({ id, startsAt, endsAt, place }: Time, title: string, to: string) => ({
  id: `interview-${id}`,
  title,
  when: { startsAt, endsAt },
  place,
  to,
});

/** A candidate's own. `to` is the page it links to. */
export const myInterviewEntry = (job: string, time: Time, to: string): PathCalendarEntry =>
  entry(time, `Interview: ${job}`, to);

/** One the panel holds, by the organisation's own name for that stage. */
export const interviewEntry = (
  slot: Time & Pick<Slot, 'vacancy' | 'stage'>,
  to: string,
): PathCalendarEntry => entry(slot, `${slot.stage.name}: ${slot.vacancy.name}`, to);
