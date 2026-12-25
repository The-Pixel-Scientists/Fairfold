// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PageCalendarEntry } from '@pixel-scientists/ui';

import { appointmentEntry, type CaseAppointment } from '../contracts/index.ts';
import { casePath } from './paths.ts';

export const CALENDAR_HINT =
  'Your calendar gets the time and the case reference, not the person’s name or where you are meeting.';

export const calendarEntry = (
  appointment: Pick<CaseAppointment, 'id' | 'startsAt' | 'minutes'>,
  of: { id: string; reference: string },
): PageCalendarEntry => appointmentEntry(appointment, of.reference, casePath(of.id));
