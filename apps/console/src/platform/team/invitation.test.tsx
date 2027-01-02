// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  consoleSession,
  eastmere,
  northfield,
  problem,
  signedOut,
  stubApi,
} from '../../testing/api.ts';
import type { Reply } from '../../testing/api.ts';
import { expectTitle, openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, ok } from '../settings/testing.ts';

setUpConsoleTests();

const ACCEPT = 'POST /auth/invitations/accept';
const TOKEN = 'tok_0123456789abcdefghijklmnopqrstuvwxyz';
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

function openInvitation(
  handlers: Record<string, Reply | ((body: unknown) => Reply)>,
  hash = `#token=${TOKEN}`,
) {
  const sent = stubApi(handlers);
  openConsole(`/northfield/invitation${hash}`);
  return sent;
}

describe('the invitation page, signed out', () => {
  it('sends them to create an account or sign in in a new tab, with the invited address, and keeps this one', async () => {
    const sent = openInvitation({ [SESSION]: signedOut });

    await heading('Join Northfield Foundation');

    expect(screen.getByText(/create an account or sign in/)).toBeTruthy();
    expect(screen.getByText(/Keep this tab open/)).toBeTruthy();
    expect(
      screen.getByText(/If you close it, open the link in your invitation email again/),
    ).toBeTruthy();
    const create = screen.getByRole('link', { name: 'Create an account (opens in a new tab)' });
    expect(create.getAttribute('href')).toBe('/northfield/sign-up');
    expect(create.getAttribute('target')).toBe('_blank');
    expect(
      screen.getByRole('link', { name: 'Sign in (opens in a new tab)' }).getAttribute('href'),
    ).toBe('/northfield/sign-in');
    expect(sent.map(({ key }) => key)).toEqual([SESSION]);
    await expectTitle('Accept your invitation – Fairfold console');
  });

  it('keeps the token in the page only: out of the address, the links and storage', async () => {
    openInvitation({ [SESSION]: signedOut });
    await heading('Join Northfield Foundation');

    expect(window.location.href).not.toContain(TOKEN);
    expect(window.location.hash).toBe('');
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href') ?? '').not.toContain(TOKEN);
    }
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('says the link is not valid when it has no token', async () => {
    openInvitation({ [SESSION]: signedOut }, '');
    expect(await heading('This invitation link is not valid')).toBe(document.activeElement);
    expect(screen.getByText(/ask the person who invited you for a new invitation/)).toBeTruthy();
  });

  it('says the link is not valid for a token of the wrong shape, and sends nothing', async () => {
    const sent = openInvitation({ [SESSION]: ok(administrator()) }, '#token=short');

    expect(await heading('This invitation link is not valid')).toBeTruthy();
    expect(sent.map(({ key }) => key)).not.toContain(ACCEPT);
  });
});

describe('the invitation page, signed in', () => {
  it('names the address and accepts with the token, then opens the console', async () => {
    const user = userEvent.setup();
    const sent = openInvitation({
      [SESSION]: ok(consoleSession({ active: null, memberships: [] })),
      [ACCEPT]: ok(administrator()),
    });

    await heading('Accept your invitation');
    expect(screen.getByText('ada@example.org')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe('/northfield/');
    });
    expect(sent.find(({ key }) => key === ACCEPT)?.body).toEqual({ token: TOKEN });
  });

  it('says what can be wrong when the token is refused, and starts again once they sign out (#1200)', async () => {
    const user = userEvent.setup();
    openInvitation({
      [SESSION]: ok(consoleSession({ active: null, memberships: [] })),
      [ACCEPT]: problem(404, 'Not found.'),
      'POST /auth/sign-out': { status: 204 },
    });

    await heading('Accept your invitation');
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(await heading('You cannot accept this invitation')).toBe(document.activeElement);
    const main = screen.getByRole('main').textContent;
    expect(main).toContain('You are signed in as ada@example.org');
    expect(main).toContain('only when you sign in at Northfield Foundation');
    expect(main).toContain('Ask the person who invited you for a new one.');
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
    expect(window.location.pathname).toBe('/northfield/invitation');

    // The link is kept, so the right person can go on from here.
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await heading('Join Northfield Foundation')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in (opens in a new tab)' })).toBeTruthy();
  });

  it('says which organisation it is for when they are signed in at another, and offers to sign out (#1200)', async () => {
    const user = userEvent.setup();
    const sent = openInvitation({
      [SESSION]: ok(consoleSession({ active: eastmere, memberships: [eastmere] })),
      'POST /auth/sign-out': { status: 204 },
    });

    await heading('Join Northfield Foundation');
    const main = screen.getByRole('main').textContent;
    expect(main).toContain('you are signed in at Eastmere Trust as ada@example.org');
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    const signIn = await screen.findByRole('link', { name: 'Sign in (opens in a new tab)' });
    expect(signIn.getAttribute('href')).toBe('/northfield/sign-in');
    expect(sent.map(({ key }) => key)).not.toContain(ACCEPT);
  });

  it('leads somebody who has joined to the organisation (#1200)', async () => {
    openInvitation({ [SESSION]: ok(administrator()) });

    await heading('You are in the Northfield Foundation team');
    expect(screen.getByRole('link', { name: 'Open the console' }).getAttribute('href')).toBe(
      '/northfield/',
    );
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
  });

  it('switches somebody who has joined and is signed in at another organisation (#1200)', async () => {
    openInvitation({
      [SESSION]: ok(consoleSession({ active: eastmere, memberships: [eastmere, northfield] })),
    });

    await heading('You are in the Northfield Foundation team');
    expect(screen.getByRole('button', { name: 'Switch to Northfield Foundation' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Eastmere/ })).toBeNull();
  });

  it('says what went wrong when the service fails, and lets them try again', async () => {
    const user = userEvent.setup();
    openInvitation({
      [SESSION]: ok(consoleSession({ active: null, memberships: [] })),
      [ACCEPT]: problem(503, 'The service is busy. Try again in a minute.'),
    });

    await heading('Accept your invitation');
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText('The service is busy. Try again in a minute.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept invitation' })).toBeTruthy();
  });

  it('offers to sign out, for someone signed in with the wrong address', async () => {
    const user = userEvent.setup();
    stubApi({
      [SESSION]: ok(consoleSession({ active: null, memberships: [] })),
      'POST /auth/sign-out': { status: 204 },
    });
    openConsole(`/northfield/invitation#token=${TOKEN}`);

    await heading('Accept your invitation');
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await heading('Join Northfield Foundation')).toBeTruthy();
    expect(
      within(screen.getByRole('main')).getByRole('link', {
        name: 'Create an account (opens in a new tab)',
      }),
    ).toBeTruthy();
  });

  it('says to finish signing in first, when the authenticator app is still to set up', async () => {
    openInvitation({ [SESSION]: ok(consoleSession({ mfa: 'enrol' })) });

    await heading('Join Northfield Foundation');

    expect(screen.getByText(/finish signing in, in a new tab, before you can accept/)).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Set up your authenticator app (opens in a new tab)' })
        .getAttribute('href'),
    ).toBe('/northfield/set-up-authenticator');
  });

  it('offers to accept once they come back to the tab signed in, the token kept in the page', async () => {
    let signedIn = false;
    const sent = openInvitation({
      [SESSION]: () =>
        signedIn ? ok(consoleSession({ active: null, memberships: [] })) : signedOut,
    });
    await heading('Join Northfield Foundation');

    // They create an account and set up the authenticator in the other tab, then come back.
    signedIn = true;
    window.dispatchEvent(new Event('focus'));

    expect(await heading('Accept your invitation')).toBeTruthy();
    expect(sent.filter(({ key }) => key === SESSION).length).toBeGreaterThan(1);
  });

  it('says it could not check the session, and offers to try again', async () => {
    openInvitation({ [SESSION]: problem(503, 'The service is busy.') });

    expect(await heading('We could not check your session')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
