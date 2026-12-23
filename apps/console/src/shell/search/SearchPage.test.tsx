// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';

setUpConsoleTests();

const SEARCH = 'POST /console/search';
const id = '3f6c1a52-8d0e-4b7a-9c21-5e4d3b2a1f00';
const session = (options = {}) => ({
  'GET /auth/session': { status: 200, body: consoleSession(options) },
});
const answer = (more: boolean, count = 1) => ({
  status: 200,
  body: {
    audience: 'staff',
    groups:
      count === 0
        ? []
        : [
            {
              module: 'grants',
              results: [
                { kind: 'grants.application', id, label: 'Community garden', detail: 'Intake' },
              ],
              more,
            },
          ],
  },
});
const field = () => screen.findByRole('textbox', { name: 'Search for' });

describe('the page of search results', () => {
  it('opens empty, and searches for what is typed when it is sent', async () => {
    const sent = stubApi({ ...session(), [SEARCH]: answer(true) });
    openConsole('/northfield/search');
    await userEvent.type(await field(), ' garden ');
    expect(sent.filter(({ key }) => key === SEARCH)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));

    await screen.findByRole('link', { name: 'Community garden' });
    expect(screen.getByText('More than 1 result')).toBeTruthy();
    expect(
      screen.getByText(
        'Not everything that matched is shown. Type more of the name to narrow it down.',
      ),
    ).toBeTruthy();
    expect(sent.filter(({ key }) => key === SEARCH)).toHaveLength(1);
    expect(window.location.search).toBe('');
  });

  it('says what is wrong with nothing, and with too little, without searching', async () => {
    const sent = stubApi(session());
    openConsole('/northfield/search');
    await field();
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Enter what you want to find')).toBeTruthy();
    await userEvent.type(await field(), 'g{Enter}');
    expect(await screen.findByText('Enter at least 2 characters')).toBeTruthy();
    expect(sent.filter(({ key }) => key === SEARCH)).toEqual([]);
  });

  it('says when nothing was found, and when the search did not run', async () => {
    stubApi({ ...session(), [SEARCH]: answer(false, 0) });
    openConsole('/northfield/search');
    await userEvent.type(await field(), 'garden{Enter}');
    expect(await screen.findByText('No results for that search')).toBeTruthy();

    stubApi({ ...session(), [SEARCH]: problem(500, 'Broken.') });
    await userEvent.type(await field(), 's{Enter}');
    expect(await screen.findByText('The search did not run. Try again')).toBeTruthy();
  });

  it('is not found for a member who may not search', async () => {
    stubApi(session({ roles: [] }));
    openConsole('/northfield/search');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Page not found');
    });
  });
});
