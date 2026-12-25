// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An appointment as a calendar takes it, from the button on the page and
// from a member's own calendar link (ADR 0093) alike. Calendars are often
// shared and kept by another company, so it says no more than the case's
// reference: not the person, what it is about, or where they will be.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import type { CaseAppointment } from './cases.ts';

/** `to` is the page it links to. */
export const appointmentEntry = (
  { id, startsAt, minutes }: Pick<CaseAppointment, 'id' | 'startsAt' | 'minutes'>,
  reference: string,
  to: string,
): PathCalendarEntry => ({
  id: `appointment-${id}`,
  title: `Appointment, case ${reference}`,
  when: { startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60_000).toISOString() },
  to,
});
