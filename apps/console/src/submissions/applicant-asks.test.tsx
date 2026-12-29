// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What applicants and grantees ask staff for (#242): a colleague's ask to
// take an application over, approved here, and an ask to change a grant,
// which leads to the grant's page.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok, SESSION } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const HANDOVER = '00000000-0000-4000-8000-000000000d01';
const APPLICATION = '00000000-0000-4000-8000-000000000d02';
const ASK = '00000000-0000-4000-8000-000000000d03';

const handovers = {
  handovers: [
    {
      id: HANDOVER,
      applicationId: APPLICATION,
      submitted: true,
      organisation: 'Eastmere Community Garden',
      round: 'Spring 2027',
      from: 'Ada Lovell',
      to: 'Sam Okafor',
      requestedAt: '2026-12-20T10:00:00.000Z',
    },
  ],
};

const changes = {
  requests: [
    {
      id: ASK,
      submissionId: APPLICATION,
      grant: 'Eastmere Community Garden, Community Grants',
      kind: 'time',
      label: 'More time',
      requestedAt: '2026-12-20T11:00:00.000Z',
    },
  ],
};

describe('asks from applicants', () => {
  it('approves a colleague’s ask to take over, and links an ask to change a grant', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(consoleSession()),
      'GET /console/application-handovers': ok(handovers),
      'GET /console/variation-requests': ok(changes),
      [`POST /console/application-handovers/${HANDOVER}`]: ok({ handovers: [] }),
    });
    openConsole('/northfield/applicant-asks');

    expect(await screen.findByText(/Sam Okafor asks to take over from Ada Lovell/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Eastmere Community Garden, Community Grants' }),
    ).toBeTruthy();
    expect(screen.getByText(/More time, asked/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Approve/ }));
    expect(await screen.findByText('Sam Okafor is now the applicant.')).toBeTruthy();
    expect(
      sent.filter(({ key }) => key === `POST /console/application-handovers/${HANDOVER}`),
    ).toEqual([
      { key: `POST /console/application-handovers/${HANDOVER}`, body: { approve: true } },
    ]);
  });
});
