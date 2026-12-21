// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, ids, manager, noCase, ok, programme, reads } from './fixtures.ts';

setUpConsoleTests();

const asha = { membershipId: '1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9', name: 'Asha Patel' };
const bea = { membershipId: '2e3d4c5b-6a79-4886-95a4-b3c2d1e0f9a8', name: 'Bea Okafor' };
const decision = {
  id: '3d4c5b6a-7988-4695-a4b3-c2d1e0f9a8b7',
  title: 'Community spaces strategy',
  outcome: 'Approved',
  decidedOn: '2026-11-30',
  board: 'Trustees',
  boardId: '4c5b6a79-8869-4a4b-b3c2-d1e0f9a8b7c6',
};

const written = {
  ...noCase,
  status: 'waiting',
  activity: 'direct_charitable',
  need: 'Halls are closing.',
  strategicFit: 'Stronger places.',
  outcomes: 'More halls open.',
  sponsor: asha,
  budgetHolder: bea,
  budgetMinor: 25_000_000,
  boardDecision: decision,
  approval: {
    requestId: '4c5b6a79-8896-45a4-b3c2-d1e0f9a8b7c6',
    status: 'pending',
    approvals: 0,
    requiredApprovals: 1,
    canDecide: true,
  },
  requestedBy: asha,
  complete: true,
  updatedAt: '2026-12-01T10:00:00.000Z',
  updatedBy: asha,
};

describe("a programme's case", () => {
  it('says what to write when there is none, with the way to write it', async () => {
    stubApi({ ...manager(), ...reads });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    expect(await screen.findByRole('heading', { level: 2, name: 'Business case' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: 'No case written yet' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Write the case' }).getAttribute('href')).toBe(
      `/northfield/programmes/${ids.programme}/case`,
    );
  });

  it('shows the figures, the next step and the case, and approves it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      ...reads,
      [api.programmeCase]: ok(written),
      [api.approveCase]: ok({ ...written, status: 'approved', approval: null }),
    });
    openConsole(`/northfield/programmes/${programme.id}`);
    await heading('Community Spaces Fund');

    const figures = await screen.findByRole('group', { name: 'Business case figures' });
    expect(within(figures).getByText('£250,000')).toBeTruthy();
    expect(within(figures).getByText('Direct charitable activity')).toBeTruthy();
    expect(within(figures).getByText('Waiting for approval')).toBeTruthy();
    expect(within(figures).getByText('Asha Patel')).toBeTruthy();
    expect(within(figures).getByText('Bea Okafor')).toBeTruthy();
    expect(screen.getByText('Waiting for your approval.')).toBeTruthy();
    expect(screen.getByText('Halls are closing.')).toBeTruthy();
    expect(
      screen.getByText('Community spaces strategy: Approved by Trustees on 30 November 2026'),
    ).toBeTruthy();
    // Nothing changes while it waits.
    expect(screen.queryByRole('link', { name: 'Edit the case' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Approve the case' }));
    expect(await screen.findByText('Your approval is recorded.')).toBeTruthy();
    expect(sent.map(({ key }) => key)).toContain(api.approveCase);
  });

  it('writes the case and goes back to the programme', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      ...reads,
      [api.caseChoices]: ok({ members: [asha, bea], boardDecisions: [decision] }),
      [api.saveCase]: ok({ ...written, status: 'draft', approval: null }),
    });
    openConsole(`/northfield/programmes/${programme.id}/case`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Business case' })).toBeTruthy();

    await user.click(await screen.findByRole('radio', { name: 'Direct charitable activity' }));
    await user.type(screen.getByRole('textbox', { name: /^Need/ }), 'Halls are closing.');
    await user.type(
      screen.getByRole('textbox', { name: /^Fit with our strategy/ }),
      'Stronger places.',
    );
    await user.type(screen.getByRole('textbox', { name: /^Outcomes/ }), 'More halls open.');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Sponsor/ }), asha.membershipId);
    await user.type(screen.getByRole('textbox', { name: /^Total budget/ }), '250000');
    await user.selectOptions(
      screen.getByRole('combobox', { name: /^Board decision/ }),
      decision.id,
    );
    await user.click(screen.getByRole('button', { name: 'Save the case' }));

    await heading('Community Spaces Fund');
    const save = sent.find(({ key }) => key === api.saveCase);
    expect(save?.body).toEqual({
      activity: 'direct_charitable',
      need: 'Halls are closing.',
      strategicFit: 'Stronger places.',
      outcomes: 'More halls open.',
      indicators: '',
      risks: '',
      sponsorId: asha.membershipId,
      budgetHolderId: null,
      budgetMinor: 25_000_000,
      boardDecisionId: decision.id,
    });
  });
});
