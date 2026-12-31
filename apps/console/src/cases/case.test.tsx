// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A case page keeps what was there before: what a concern said until it was
// changed, and how the case ended the last time.

import { defaultCaseLists } from '@pixel-scientists/cases/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const ok = (body: unknown) => ({ status: 200, body });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CASE = uuid(1);
const SERVICE = { id: uuid(2), name: 'Housing advice' };
const RAISER = { id: uuid(3), name: 'Ada Lovelace' };
const CHANGER = { id: uuid(4), name: 'Grace Hopper' };
const raised = '2026-10-01T09:00:00.000Z';
const changed = '2026-10-08T14:30:00.000Z';

const lists = {
  ...defaultCaseLists,
  flagKinds: [{ code: 'self_harm', label: 'Risk of self-harm', inUse: true }],
  endReasons: [{ code: 'done', label: 'Got the help they wanted', inUse: true }],
};

const record = {
  id: CASE,
  reference: 'K7F-2QM',
  clientName: 'Joan Sample',
  service: SERVICE,
  state: 'open',
  priority: 'normal',
  referredOn: '2026-09-01',
  assigned: [],
  flag: 'note',
  lastContactAt: null,
  nextAppointmentAt: null,
  reviewOn: null,
  late: false,
  restricted: false,
  erased: false,
  client: null,
  reminderDays: 1,
  reason: '',
  source: 'self',
  referrer: '',
  referrerContact: '',
  referrerOrganisation: null,
  fromForm: false,
  openedOn: '2026-09-05',
  closedOn: null,
  endReason: null,
  endSummary: '',
  restrictionReason: null,
  on: [],
  goals: [],
  appointments: [],
  flags: [
    {
      id: uuid(5),
      updatedAt: changed,
      kind: 'self_harm',
      level: 'note',
      detail: 'Seems better now.',
      reviewOn: null,
      raisedAt: raised,
      raisedBy: RAISER,
      endedOn: null,
      endedBy: null,
      endNote: '',
      earlier: [
        {
          id: uuid(6),
          kind: 'self_harm',
          level: 'serious',
          detail: 'Ring the crisis team first.',
          reviewOn: null,
          changedAt: changed,
          changedBy: CHANGER,
        },
      ],
    },
  ],
  documents: [],
  assessments: [],
  outcomes: [],
  earlierClosings: [
    {
      id: uuid(7),
      closedOn: '2026-09-20',
      reason: 'done',
      summary: 'Moved into the new flat.',
      outcomes: [{ outcomeId: uuid(8), name: 'A safe home', result: 'reached', note: '' }],
    },
  ],
  copyRequests: [],
  noteCount: 0,
  emergencyUntil: null,
  updatedAt: changed,
  can: { work: true, allocate: false, restrict: false },
};

it('shows what a concern said before, and how the case ended before', async () => {
  stubApi({
    'GET /auth/session': ok(consoleSession({ roles: ['case_manager'], modules: ['cases'] })),
    [`GET /console/cases/${CASE}`]: ok(record),
    [`GET /console/cases/${CASE}/history`]: ok({ events: [], nextCursor: null }),
    'GET /console/case-options': ok({
      services: [{ ...SERVICE, outcomes: [], waitDays: 28, contactDays: 21, reviewDays: 90 }],
      members: [RAISER, CHANGER],
      teams: [],
      assessmentForms: [],
    }),
    'GET /console/case-lists': ok({ lists, updatedAt: null }),
  });
  openConsole(`/northfield/cases/${CASE}`);

  const ending = within(await screen.findByRole('region', { name: 'How it ended before' }));
  expect(ending.getByText('Got the help they wanted')).toBeTruthy();
  expect(ending.getByText('Moved into the new flat.')).toBeTruthy();
  expect(ending.getByText('A safe home')).toBeTruthy();

  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: /Concerns/ }));
  // Whoever raised it did not write what it says now.
  expect(screen.getByText(/^Raised by Ada Lovelace, .*\. Changed by Grace Hopper, /)).toBeTruthy();
  await user.click(screen.getByText('What it said before'));
  expect(screen.getByText('Ring the crisis team first.')).toBeTruthy();
  expect(screen.getByText(/^Until Grace Hopper changed it, /)).toBeTruthy();
});
