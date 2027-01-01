// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { heading, ids, manager, ok, reads } from './fixtures.ts';

setUpConsoleTests();

const ORGANISATION = '5b6a7988-9695-44b3-a2d1-e0f9a8b7c6d5';
const INTEREST = '6a798896-95a4-43c2-b1e0-f9a8b7c6d5e4';
const EARLIER = '79889695-a4b3-42d1-a0f9-a8b7c6d5e4f3';

const api = {
  entry: `GET /console/rounds/${ids.round}/entry`,
  setEntry: `PUT /console/rounds/${ids.round}/entry`,
  invite: `POST /console/rounds/${ids.round}/invitations`,
  search: 'POST /console/party-search',
};

const entry = {
  roundId: ids.round,
  access: 'open',
  interestRound: null,
  reapplyAfterMonths: null,
  invitations: [],
  fromInterest: [],
  roundChoices: [{ id: INTEREST, title: 'Expressions of interest 2026' }],
  feeds: [],
};

const invited = {
  ...entry,
  access: 'invited',
  interestRound: { id: INTEREST, title: 'Expressions of interest 2026' },
  reapplyAfterMonths: 12,
  invitations: [
    {
      id: '8896a5b4-c3d2-41e0-9f8a-b7c6d5e4f302',
      organisation: { id: ORGANISATION, name: 'Riverside Lunch Club', current: true },
      note: '',
      invitedAt: '2026-12-01T10:00:00.000Z',
      invitedBy: { membershipId: ids.author, name: 'Ada Reed' },
      revokedAt: null,
      applied: false,
    },
  ],
  fromInterest: [
    {
      organisation: {
        id: '9695a4b3-c2d1-40f9-8a7b-6c5d4e3f2011',
        name: 'Hilltop Hall',
        current: true,
      },
      submissionId: EARLIER,
      applied: true,
    },
  ],
};

const openTab = async () => {
  const user = userEvent.setup();
  openConsole(`/northfield/rounds/${ids.round}`);
  await heading('Autumn 2026');
  await user.click(screen.getByRole('tab', { name: 'Who can apply' }));
  return user;
};

describe('who can apply to a round', () => {
  it('limits the round to invited organisations fed by expressions of interest', async () => {
    const sent = stubApi({
      ...manager(),
      ...reads,
      [api.entry]: ok(entry),
      [api.setEntry]: ok(invited),
    });
    const user = await openTab();

    const figures = await screen.findByRole('group', { name: 'Entry figures' });
    expect(within(figures).getByText('Any organisation')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: 'No one invited yet' })).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: /Only organisations you invite/ }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: /^Expressions of interest/ }),
      INTEREST,
    );
    await user.type(screen.getByRole('textbox', { name: /^Months before/ }), '12');
    await user.selectOptions(
      screen.getByRole('combobox', { name: /^Referees each applicant names/ }),
      '2',
    );
    expect(screen.getByText(/Applications already started need them too/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Reference questions' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save who can apply' }));

    expect(await screen.findByText('Saved. Applicants see the change straight away.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.setEntry)?.body).toEqual({
      access: 'invited',
      interestRoundId: INTEREST,
      reapplyAfterMonths: 12,
      applicants: 'organisations',
      host: 'none',
      refereesWanted: 2,
    });
    expect(within(figures).getByText('Only organisations you invite')).toBeTruthy();
    expect(within(figures).getByText('Declined organisations wait 12 months')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Invitations, one row for each invitation' });
    expect(within(table).getByRole('rowheader', { name: 'Riverside Lunch Club' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Accepted in Expressions of interest 2026' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Hilltop Hall' }).getAttribute('href')).toBe(
      `/northfield/submissions/${EARLIER}`,
    );
  });

  it('invites an organisation found in CRM', async () => {
    const sent = stubApi({
      ...manager(),
      ...reads,
      [api.entry]: ok(entry),
      [api.search]: ok({
        audience: 'staff',
        groups: [
          {
            module: 'party',
            results: [
              { kind: 'party.organisation', id: ORGANISATION, label: 'Riverside Lunch Club' },
            ],
            more: false,
          },
        ],
      }),
      [api.invite]: ok({ ...entry, invitations: invited.invitations }),
    });
    const user = await openTab();

    await user.type(
      await screen.findByRole('combobox', { name: /^Invite an organisation/ }),
      'Riverside',
    );
    await user.click(await screen.findByRole('option', { name: 'Riverside Lunch Club' }));

    expect(await screen.findByText('Riverside Lunch Club is invited.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.invite)?.body).toEqual({
      organisationId: ORGANISATION,
      note: '',
    });
  });

  it('asks before withdrawing an invitation', async () => {
    const [invitation] = invited.invitations;
    const revoke = `POST /console/rounds/${ids.round}/invitations/${invitation?.id ?? ''}/revoke`;
    const sent = stubApi({
      ...manager(),
      ...reads,
      [api.entry]: ok(invited),
      [revoke]: ok({
        ...invited,
        invitations: [{ ...invitation, revokedAt: '2026-12-02T10:00:00.000Z' }],
      }),
    });
    const user = await openTab();

    await user.click(
      await screen.findByRole('button', {
        name: /^Withdraw\s*the invitation to Riverside Lunch Club$/,
      }),
    );
    const asked = await screen.findByRole('dialog', { name: 'Withdraw this invitation?' });
    // Nothing is withdrawn until the question is answered.
    expect(sent.map(({ key }) => key)).not.toContain(revoke);
    await user.click(within(asked).getByRole('button', { name: 'Withdraw invitation' }));
    expect(await screen.findByText('Invitation withdrawn.')).toBeTruthy();
    expect(sent.map(({ key }) => key)).toContain(revoke);
  });
});
