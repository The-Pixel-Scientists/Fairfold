// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { CaseAppointment } from '../contracts/index.ts';
import { calendarEntry } from './calendar.ts';

const appointment: CaseAppointment = {
  id: '00000000-0000-4000-8000-000000000001',
  updatedAt: '2027-01-02T09:00:00.000Z',
  kind: 'home_visit',
  startsAt: '2027-01-05T14:30:00.000Z',
  minutes: 45,
  place: '3 Harbour Row',
  member: { id: '00000000-0000-4000-8000-000000000002', name: 'Owen Charlton' },
  note: 'Use the side door',
  state: 'booked',
  reminder: null,
};

describe('calendarEntry', () => {
  it('says when, and the reference, and nothing about the person', () => {
    const entry = calendarEntry(appointment, {
      id: '00000000-0000-4000-8000-000000000003',
      reference: 'MEY-BSU',
    });
    expect(entry).toEqual({
      id: 'appointment-00000000-0000-4000-8000-000000000001',
      title: 'Appointment, case MEY-BSU',
      when: { startsAt: '2027-01-05T14:30:00.000Z', endsAt: '2027-01-05T15:15:00.000Z' },
      to: '/cases/00000000-0000-4000-8000-000000000003',
    });
  });
});
