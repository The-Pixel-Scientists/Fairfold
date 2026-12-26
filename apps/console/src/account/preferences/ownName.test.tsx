// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SESSION, heading, ok } from '../../platform/settings/testing.ts';
import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';

setUpConsoleTests();

const NAME = 'GET /auth/account/name';
const SAVE = 'POST /auth/account/name';
const NONE = { givenName: null, familyName: null };
const MARY = { givenName: 'Mary', familyName: 'Somerville' };
const ASKS = 'Your colleagues cannot see your name yet';

const signedIn = { [SESSION]: ok(consoleSession()) };

describe('a colleague’s own name', () => {
  it('is asked for on the home page while there is none', async () => {
    stubApi({ ...signedIn, [NAME]: ok(NONE) });
    openConsole('/northfield/');

    expect(await screen.findByText(ASKS)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add your name' }).getAttribute('href')).toBe(
      '/northfield/account/preferences',
    );
  });

  it('is not asked for once given, or when it could not be read', async () => {
    for (const reply of [ok(MARY), problem(503, 'The service is busy.')]) {
      const sent = stubApi({ ...signedIn, [NAME]: reply });
      const { unmount } = openConsole('/northfield/');
      await screen.findByRole('heading', { level: 1 });
      await expect.poll(() => sent.some(({ key }) => key === NAME)).toBe(true);
      expect(screen.queryByText(ASKS)).toBeNull();
      unmount();
    }
  });

  it('is given and changed on the preferences page', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...signedIn, [NAME]: ok(NONE), [SAVE]: ok(MARY) });
    openConsole('/northfield/account/preferences');
    await heading('Your preferences');

    await user.type(await screen.findByLabelText('First name'), 'Mary');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('link', { name: 'Enter your last name.' })).toBeTruthy();
    expect(sent.some(({ key }) => key === SAVE)).toBe(false);

    await user.type(screen.getByLabelText('Last name'), 'Somerville');
    await user.click(screen.getByRole('button', { name: 'Save name' }));

    expect(await screen.findByText('Name saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === SAVE)?.body).toEqual(MARY);
  });
});
