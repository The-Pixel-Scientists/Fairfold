// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff read before they publish a vote's results: each decision beside
// its result, and what has been withdrawn since.

import type { VoteDetail } from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { manager, ok, uuid } from '../decisions/fixtures.ts';
import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const member = { membershipId: uuid(9), name: 'Ada Reed' };
const PATH = `/northfield/votes/${uuid(1)}`;

const option = (
  n: number,
  title: string,
  goesForward: boolean,
  change: Partial<VoteDetail['options'][number]> = {},
): VoteDetail['options'][number] => ({
  id: uuid(20 + n),
  submission: { id: uuid(30 + n), applicant: `${title} group` },
  title,
  summary: '',
  costMinor: null,
  agreed: true,
  outcome: { goesForward, reason: '' },
  decisionReleased: change.decision !== undefined,
  ...change,
});

const vote = (options: VoteDetail['options'], outcomeNote = ''): VoteDetail => ({
  id: uuid(1),
  title: 'Choose the projects',
  introduction: '',
  eligibility: '',
  round: { id: uuid(2), title: 'Autumn' },
  programme: { id: uuid(3), title: 'Harbour Pot' },
  kind: 'one',
  maxChoices: null,
  budgetMinor: null,
  currency: 'GBP',
  opensAt: '2026-10-01T09:00',
  closesAt: '2026-10-20T17:00',
  timeZone: 'Europe/London',
  signUp: false,
  postcodeAreas: [],
  keepVotersDays: 180,
  state: 'confirmed',
  publicUrl: 'https://portal.example.org/votes/1',
  options,
  register: {
    voters: 12,
    listed: 0,
    signedUp: 0,
    codes: 12,
    waiting: 0,
    sending: 0,
    failed: 0,
    remindedAt: null,
  },
  turnout: [],
  toFinish: [],
  counts: [
    {
      number: 1,
      countedAt: '2026-10-21T09:00:00.000Z',
      countedBy: member,
      voters: 12,
      ballots: 12,
      agrees: true,
      results: options.map(({ id }, index) => ({
        optionId: id,
        votes: 7 - index,
        score: 7 - index,
        place: index + 1,
        tied: false,
      })),
      digest: 'ab',
    },
  ],
  outcomeNote,
  updatedBy: member,
  updatedAt: '2026-10-21T09:00:00.000Z',
});

const open = async (detail: VoteDetail) => {
  const user = userEvent.setup();
  stubApi({ ...manager(), [`GET /console/votes/${uuid(1)}`]: ok(detail) });
  openConsole(PATH);
  await user.click(await screen.findByRole('tab', { name: 'Count and outcome' }));
  return user;
};

describe('publishing the results of a vote', () => {
  it('shows each decision beside its result, and warns where the two disagree (#1152)', async () => {
    const user = await open(
      vote([
        option(1, 'Hot soup', true, { decision: 'declined' }),
        option(2, 'Rowers', false, { decision: 'accepted' }),
        option(3, 'Garden', false, { decision: 'declined' }),
      ]),
    );
    const table = within(screen.getByRole('table', { name: 'The results beside the decisions' }));
    expect(
      table
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['Hot soupYesDeclined', 'RowersNoAccepted', 'GardenNoDeclined']);
    expect(
      screen.getByText('The results and the decisions disagree about 2 submissions'),
    ).toBeTruthy();
    expect(screen.getByText(/^Hot soup, Rowers\./)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Publish the results' }));
    expect(screen.getByRole('dialog').textContent).toContain('there is no note to say why');
  });

  it('says nothing of it where they agree', async () => {
    await open(
      vote([
        option(1, 'Hot soup', true, { decision: 'accepted' }),
        option(2, 'Rowers', false, { decision: 'declined' }),
      ]),
    );
    expect(screen.getByRole('button', { name: 'Publish the results' })).toBeTruthy();
    expect(screen.queryByText(/disagree/)).toBeNull();
  });

  it('does not wait for one that was withdrawn, or let it be ticked (#1146)', async () => {
    const user = await open(
      vote([
        option(1, 'Hot soup', false, { withdrawn: true }),
        option(2, 'Rowers', true, { decision: 'accepted' }),
      ]),
    );
    expect(screen.getByText(/Hot soup was withdrawn/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish the results' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Change the outcome' }));
    expect(screen.getByText('Withdrawn, so it cannot go forward')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Hot soup/ })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /Why Hot soup/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Rowers/ })).toBeTruthy();
  });
});
