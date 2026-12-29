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
            unsent: 8,
            startedLately: 3,
            savedLately: 6,
            sent: 20,
            sentLately: 5,
          },
        ],
      }),
    });
    openConsole('/northfield/applications-under-way');

    const table = await screen.findByRole('table', { name: 'Applications in each open round' });
    const line = within(table).getByRole('row', { name: /^Autumn 2026/ });
    expect(
      within(line)
        .getAllByRole('cell')
        .slice(1)
        .map((cell) => cell.textContent),
    ).toEqual(['8', '3', '6', '20', '5']);
    expect(
      screen.getByRole('group', { name: 'Applications in open rounds' }).textContent,
    ).toContain('Worked on this week675% of those being written');
    expect(screen.getByText(/never what is in one or who is writing it/)).toBeTruthy();
  });

  it('says so when no round is open', async () => {
    stubApi({ ...manager(), [COUNTS]: ok({ rounds: [] }) });
    openConsole('/northfield/applications-under-way');
    expect(await screen.findByRole('heading', { name: 'No round is open' })).toBeTruthy();
  });
});
