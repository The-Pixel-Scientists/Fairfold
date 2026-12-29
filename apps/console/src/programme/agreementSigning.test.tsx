// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many people sign a new grant agreement: what ships, a number refused
// beside the box, and saving over what was opened.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { heading, manager, ok, reads } from './fixtures.ts';

setUpConsoleTests();

const ROUTE = '/console/agreement-signing';

describe('the signing agreements page', () => {
  it('starts from one signature, refuses a wrong number and saves a right one', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      ...reads,
      [`GET ${ROUTE}`]: ok({ signaturesNeeded: 1, updatedAt: null }),
      [`PUT ${ROUTE}`]: ok({ signaturesNeeded: 2, updatedAt: '2027-01-04T10:00:00.000Z' }),
    });
    openConsole('/northfield/agreement-signing');
    await heading('Signing agreements');
    const box = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'How many people sign it',
    });
    expect(box.value).toBe('1');

    await user.clear(box);
    await user.type(box, '11');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('link', { name: 'Enter how many people must sign, from 1 to 10.' }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `PUT ${ROUTE}`)).toBe(false);

    await user.clear(box);
    await user.type(box, '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${ROUTE}`)?.body).toEqual({ signaturesNeeded: 2 });
  });
});
