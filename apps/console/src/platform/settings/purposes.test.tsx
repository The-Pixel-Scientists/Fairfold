// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { keyFor } from './PurposesPage.tsx';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();

const PURPOSES = 'GET /console/settings/consent-purposes';
const SAVE = 'PUT /console/settings/consent-purposes';

const funding = {
  key: 'future_funding',
  label: 'Future funding opportunities',
  description: 'News about future funding rounds',
  archived: false,
};

describe('a purpose key made from a name', () => {
  it('is small letters and underscores, and unique', () => {
    expect(keyFor('Events and workshops', [])).toBe('events_and_workshops');
    expect(keyFor('Newsletter', ['newsletter'])).toBe('newsletter_2');
    expect(keyFor('2027: Café news!', [])).toBe('cafe_news');
    expect(keyFor('', [])).toBe('purpose');
  });
});

describe('the contact purposes settings page', { timeout: 20_000 }, () => {
  it('adds a purpose with a key from its name, archives another, and sends them all', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(administrator()),
      [PURPOSES]: ok({ purposes: [funding] }),
      [SAVE]: (body) => ok(body),
    });
    openConsole('/northfield/settings/purposes');
    await heading('Contact purposes');
    const first = await screen.findByRole('region', { name: 'Future funding opportunities' });
    expect(within(first).getByText('Key: future_funding')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add a purpose' }));
    const added = screen.getByRole('region', { name: 'Purpose 2' });
    await user.type(within(added).getByRole('textbox', { name: /^Name/ }), 'Events');
    await user.type(
      within(added).getByRole('textbox', { name: /^What people hear about/ }),
      'Invitations to our events',
    );
    await user.click(within(first).getByRole('checkbox', { name: /^Archive/ }));
    await user.click(screen.getByRole('button', { name: 'Save purposes' }));

    expect(await screen.findByText('Saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === SAVE)?.body as {
      purposes: { key: string; archived: boolean }[];
    };
    expect(body.purposes).toEqual([
      { ...funding, archived: true },
      {
        key: 'events',
        label: 'Events',
        description: 'Invitations to our events',
        archived: false,
      },
    ]);
  });

  it('shows why a save was refused', async () => {
    const user = userEvent.setup();
    stubApi({
      [SESSION]: ok(administrator()),
      [PURPOSES]: ok({ purposes: [funding] }),
      [SAVE]: problem(400, 'Some fields are not valid. Fix the fields listed and try again.', [
        {
          field: 'body.purposes',
          message: 'Archive Future funding opportunities rather than removing it',
        },
      ]),
    });
    openConsole('/northfield/settings/purposes');
    await heading('Contact purposes');
    await user.click(await screen.findByRole('button', { name: 'Save purposes' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Archive Future funding opportunities rather than removing it',
    );
  });
});
