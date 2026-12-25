// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An appointment as a calendar takes it. Calendars are often shared and kept
// by another company, so it says no more than the case's reference: not the
// person, what it is about, or where they will be.

import type { PageCalendarEntry } from '@pixel-scientists/ui';

import type { CaseAppointment } from '../contracts/index.ts';
import { casePath } from './paths.ts';

export const CALENDAR_HINT =
  'Your calendar gets the time and the case reference, not the person’s name or where you are meeting.';

export const calendarEntry = (
  { id, startsAt, minutes }: Pick<CaseAppointment, 'id' | 'startsAt' | 'minutes'>,
  of: { id: string; reference: string },
): PageCalendarEntry => ({
  id: `appointment-${id}`,
  title: `Appointment, case ${of.reference}`,
  when: { startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60_000).toISOString() },
  to: casePath(of.id),
});
