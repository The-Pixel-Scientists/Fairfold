// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { ids, manager, ok } from './fixtures.ts';

setUpConsoleTests();

const COUNTS = 'GET /console/applications-under-way';

describe('applications under way', () => {
  it('counts each open round, and says what staff cannot see', async () => {
    stubApi({
      ...manager(),
      [COUNTS]: ok({
        rounds: [
          {
            id: ids.round,
            title: 'Autumn 2026',
            programme: { id: ids.programme, title: 'Community Fund' },
            closesAt: '2099-01-01T17:00:00.000Z',
            timezone: 'Europe/London',
            unsent: 28,
            startedLately: 3,
            changedLately: 21,
            sent: 20,
            sentLately: 5,
          },
          {
            id: ids.intake,
            title: 'Small round',
            programme: { id: ids.programme, title: 'Community Fund' },
            closesAt: '2099-02-01T17:00:00.000Z',
            timezone: 'Europe/London',
            unsent: 8,
            startedLately: 'few',
            changedLately: 'most',
            sent: 0,
            sentLately: 0,
          },
        ],
      }),
    });
    openConsole('/northfield/applications-under-way');

    const table = await screen.findByRole('table', { name: 'Applications in each open round' });
    const line = (name: RegExp) =>
      within(within(table).getByRole('row', { name }))
        .getAllByRole('cell')
        .slice(1)
        .map((cell) => cell.textContent);
    expect(line(/^Autumn 2026/)).toEqual(['28', '3', '21', '20', '5']);
    expect(line(/^Small round/)).toEqual(['8', 'Few or none', 'Most or all', '0', '0']);
    expect(
      screen.getByRole('group', { name: 'Applications in open rounds' }).textContent,
    ).toContain(
      'Being written363 started this week, in rounds with 20 or moreChanged this week2175% of 28 being written, in rounds with 20 or more',
    );
    expect(screen.getByText(/never what is in one or who is writing it/)).toBeTruthy();
  });

  it('says so when no round is open', async () => {
    stubApi({ ...manager(), [COUNTS]: ok({ rounds: [] }) });
    openConsole('/northfield/applications-under-way');
    expect(await screen.findByRole('heading', { name: 'No round is open' })).toBeTruthy();
  });
});
