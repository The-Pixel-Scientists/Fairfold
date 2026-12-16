// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How events read: each kind and each step of attendance in the funder's
// own words (wording keys event_kind.* and attendance.*), with a tone for
// each step, and the days an event runs.

import type { WordingKey } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';
import { useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { attendanceStatuses, eventKinds } from '../contracts/index.ts';
import type { AttendanceStatus, EventSummary } from '../contracts/index.ts';
import { formatDay } from './words.ts';

export const attendanceTones: Readonly<Record<AttendanceStatus, TagTone>> = {
  invited: 'neutral',
  registered: 'info',
  attended: 'success',
  spoke: 'success',
  did_not_attend: 'warning',
};

/** What the funder calls a kind of event; a kind Fairfold does not ship shows as it is stored. */
export function useEventKindWord(): (kind: string) => string {
  const word = useWording();
  return useCallback(
    (kind: string) =>
      (eventKinds as readonly string[]).includes(kind)
        ? word(`event_kind.${kind}` as WordingKey)
        : kind,
    [word],
  );
}

/** What the funder calls each step from invitation to the day itself. */
export function useAttendanceWord(): (status: AttendanceStatus) => string {
  const word = useWording();
  return useCallback(
    (status: AttendanceStatus) =>
      attendanceStatuses.includes(status) ? word(`attendance.${status}` as WordingKey) : status,
    [word],
  );
}

/** "3 March 2027", or "3 to 5 March 2027" over several days. */
export function eventDays(event: Pick<EventSummary, 'startsOn' | 'endsOn'>): string {
  if (event.endsOn === null || event.endsOn === event.startsOn) return formatDay(event.startsOn);
  return `${formatDay(event.startsOn)} to ${formatDay(event.endsOn)}`;
}

/** Today in the member's own time zone, as YYYY-MM-DD. */
export const todayIso = () => new Date().toLocaleDateString('en-CA');

/** Where an event stands: cancelled, coming up, on now or held. */
export function eventStage(
  event: Pick<EventSummary, 'startsOn' | 'endsOn' | 'cancelledAt'>,
  today = todayIso(),
): { label: string; tone: TagTone } {
  if (event.cancelledAt !== null) return { label: 'Cancelled', tone: 'warning' };
  const last = event.endsOn ?? event.startsOn;
  if (event.startsOn > today) return { label: 'Coming up', tone: 'info' };
  if (last >= today) return { label: 'On now', tone: 'success' };
  return { label: 'Held', tone: 'neutral' };
}

/** People who came: attended or spoke. */
export const cameCount = (counts: EventSummary['counts']) => counts.attended + counts.spoke;
