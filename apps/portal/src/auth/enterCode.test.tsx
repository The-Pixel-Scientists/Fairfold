// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { applicantSession, problem, signedOut, stubApi } from '../testing/api.ts';
import { expectTitle, openPortal, setUpPortalTests } from '../testing/render.tsx';
import { backupCodeNotRight } from './EnterCodePage.tsx';
import { codeNotRight } from './failures.ts';

setUpPortalTests();

const SIGN_IN = 'POST /auth/tenants/northfield/sign-in';
const VERIFY = 'POST /auth/totp/verify';
const BACKUP = 'POST /auth/backup-codes/verify';
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const waiting = { status: 200, body: applicantSession({ mfa: 'verify' }) };

describe('signing in with an authenticator app', () => {
  it('asks for the code after the password, then goes where sign-in was headed', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      'GET /auth/session': signedOut,
      [SIGN_IN]: waiting,
      [VERIFY]: { status: 200, body: applicantSession({ mfa: 'complete' }) },
    });
    openPortal('/northfield/sign-in?next=%2Fprofile');

    await user.type(
      await screen.findByRole('textbox', { name: 'Email address' }),
      'ada@example.org',
    );
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await heading('Enter your code');
    expect(window.location.pathname + window.location.search).toBe(
      '/northfield/enter-code?next=%2Fprofile',
    );
    await expectTitle('Enter your code – Fairfold Grants');
    const code = screen.getByRole('textbox', { name: 'Code from your app' });
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');

    await user.type(code, '123456');
    await user.click(screen.getByRole('button', { name: 'Confirm code' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe('/northfield/profile');
    });
    expect(sent.find(({ key }) => key === VERIFY)?.body).toEqual({ code: '123456' });
  });

  it('keeps a session waiting for its code off every other page', async () => {
    stubApi({ 'GET /auth/session': waiting });
    openPortal('/northfield/organisations');

    await heading('Enter your code');
    expect(window.location.pathname + window.location.search).toBe(
      '/northfield/enter-code?next=%2Forganisations',
    );
  });

  it('says a wrong code is wrong, in one message', async () => {
    const user = userEvent.setup();
    stubApi({
      'GET /auth/session': waiting,
      [VERIFY]: problem(401, 'Invalid code.'),
    });
    openPortal('/northfield/enter-code');

    await user.type(await screen.findByRole('textbox', { name: 'Code from your app' }), '000000');
    await user.click(screen.getByRole('button', { name: 'Confirm code' }));

    expect((await screen.findAllByText(codeNotRight)).length).toBeGreaterThan(0);
  });

  it('takes a backup code instead, tidied, and moves focus to its heading', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      'GET /auth/session': waiting,
      [BACKUP]: { status: 200, body: applicantSession({ mfa: 'complete' }) },
    });
    openPortal('/northfield/enter-code');

    await user.click(await screen.findByRole('button', { name: 'Use a backup code' }));
    const backup = await heading('Use a backup code');
    expect(document.activeElement).toBe(backup);

    await user.type(screen.getByRole('textbox', { name: 'Backup code' }), 'ABCDE FGH2K');
    await user.click(screen.getByRole('button', { name: 'Confirm backup code' }));

    await heading('Apply for a grant');
    expect(sent.find(({ key }) => key === BACKUP)?.body).toEqual({ code: 'abcde-fgh2k' });
  });

  it('says a wrong backup code is wrong', async () => {
    const user = userEvent.setup();
    stubApi({ 'GET /auth/session': waiting, [BACKUP]: problem(401, 'Invalid code.') });
    openPortal('/northfield/enter-code');

    await user.click(await screen.findByRole('button', { name: 'Use a backup code' }));
    await user.type(screen.getByRole('textbox', { name: 'Backup code' }), 'abcde-fgh2k');
    await user.click(screen.getByRole('button', { name: 'Confirm backup code' }));

    expect((await screen.findAllByText(backupCodeNotRight)).length).toBeGreaterThan(0);
  });

  it('sends someone not signed in to sign in', async () => {
    stubApi({ 'GET /auth/session': signedOut });
    openPortal('/northfield/enter-code');

    await heading('Sign in');
  });

  it('sends a signed-in applicant on', async () => {
    stubApi({ 'GET /auth/session': { status: 200, body: applicantSession() } });
    openPortal('/northfield/enter-code');

    await heading('Apply for a grant');
  });
});
