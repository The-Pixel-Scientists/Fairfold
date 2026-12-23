// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { administrator, heading, ok, SESSION } from './testing.ts';
import { websiteOrigin } from './website.ts';

setUpConsoleTests();

const LIST = 'GET /console/settings/embed-origins';
const ADD = 'POST /console/settings/embed-origins';
const ID = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';
const row = { id: ID, origin: 'https://www.example.org', createdAt: '2027-02-01T09:00:00Z' };

async function openWebsites(handlers: Parameters<typeof stubApi>[0]) {
  const sent = stubApi({ [SESSION]: ok(administrator()), ...handlers });
  openConsole('/northfield/settings/websites');
  await heading('Websites');
  await screen.findByRole('heading', { name: 'Websites that can show your forms' });
  return sent;
}

const box = () => screen.getByRole('textbox', { name: 'Website address' });

describe('the websites page', () => {
  it('adds a website from what someone pastes, and removes one', async () => {
    const user = userEvent.setup();
    const added = { ...row, id: ID.replace('5c1d', '6c1d'), origin: 'https://example.org' };
    const sent = await openWebsites({
      [LIST]: ok({ served: true, origins: [row] }),
      [ADD]: { status: 201, body: added },
      [`DELETE /console/settings/embed-origins/${ID}`]: { status: 204 },
    });
    expect(await screen.findByText('1 February 2027')).toBeTruthy();
    expect(screen.queryByText(/does not show forms on other websites yet/)).toBeNull();

    await user.type(box(), 'example.org/apply?from=home');
    await user.click(screen.getByRole('button', { name: 'Add website' }));
    expect(await screen.findByText('https://example.org can show your forms.')).toBeTruthy();
    expect(sent.find(({ key }) => key === ADD)?.body).toEqual({ origin: 'https://example.org' });

    await user.click(screen.getByRole('button', { name: 'Remove https://www.example.org' }));
    expect(await screen.findByText(/can no longer show your forms/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove https://www.example.org' })).toBeNull();
  });

  it("refuses an address that is not https before it is sent, and shows the API's refusal", async () => {
    const user = userEvent.setup();
    const sent = await openWebsites({
      [LIST]: ok({ served: true, origins: [] }),
      [ADD]: problem(409, 'That website is already on the list.'),
    });
    expect(await screen.findByText('No website can show your forms.')).toBeTruthy();

    await user.type(box(), 'http://example.org');
    await user.click(screen.getByRole('button', { name: 'Add website' }));
    expect((await screen.findByRole('alert')).textContent).toContain('starts with https://');
    expect(sent.some(({ key }) => key === ADD)).toBe(false);

    await user.clear(box());
    await user.type(box(), 'www.example.org');
    await user.click(screen.getByRole('button', { name: 'Add website' }));
    expect(await screen.findByText('That website is already on the list.')).toBeTruthy();
  });

  it('says when the service does not serve forms to other websites', async () => {
    await openWebsites({ [LIST]: ok({ served: false, origins: [] }) });
    expect(await screen.findByText(/does not show forms on other websites yet/)).toBeTruthy();
  });

  it('takes no more once the list is full', async () => {
    const origins = Array.from({ length: 20 }, (_, index) => ({
      ...row,
      id: ID.replace('5c1d', `5c${String(index + 10)}`),
      origin: `https://site${String(index)}.example.org`,
    }));
    await openWebsites({ [LIST]: ok({ served: true, origins }) });
    expect(await screen.findByText(/holds up to 20 websites/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Website address' })).toBeNull();
  });
});

describe('websiteOrigin', () => {
  it.each([
    ['www.example.org', 'https://www.example.org'],
    [' https://Example.org/grants/apply#top ', 'https://example.org'],
    ['https://example.org:8443/', 'https://example.org:8443'],
    ['http://example.org', 'http://example.org'],
    ['https://user:secret@example.org', 'https://user:secret@example.org'],
    ['not a website', 'not a website'],
    ['', ''],
  ])('reads %j as %j', (typed, expected) => {
    expect(websiteOrigin(typed)).toBe(expected);
  });
});
