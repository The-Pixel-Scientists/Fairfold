// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { applicantSession, problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';
import { STEP_UP_NEEDED, passwordNotRight } from './useStepUp.tsx';

setUpPortalTests();

const START = 'POST /auth/account/totp/start';
const CONFIRM = 'POST /auth/account/totp/confirm';
const REMOVE = 'DELETE /auth/account/totp';
const STEP_UP_PASSWORD = 'POST /auth/step-up/password';
const STEP_UP = 'POST /auth/step-up';
const COUNT = 'GET /auth/backup-codes';
const MAKE = 'POST /auth/backup-codes';
const URI = 'otpauth://totp/Fairfold:ada%40example.org?secret=JBSWY3DPEHPK3PXP&issuer=Fairfold';
const noPasskeys = { status: 200, body: { passkeys: [] } };
const recent = () => new Date(Date.now() + 5 * 60_000).toISOString();

/** Refuses once with the step-up answer, then gives `reply`. */
function afterStepUp(reply: Reply) {
  let asked = false;
  return () => {
    if (asked) return reply;
    asked = true;
    return problem(403, STEP_UP_NEEDED);
  };
}

describe('setting up an authenticator app', () => {
  it('asks for the password alone, shows the key, and signs out everywhere once a code confirms it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      'GET /auth/session': { status: 200, body: applicantSession() },
      'GET /auth/passkeys': noPasskeys,
      [START]: afterStepUp({ status: 200, body: { key: 'JBSWY3DPEHPK3PXP', uri: URI } }),
      [STEP_UP_PASSWORD]: {
        status: 200,
        body: { ...applicantSession(), recentAuthUntil: recent() },
      },
      [CONFIRM]: { status: 204 },
    });
    openPortal('/northfield/account');

    await user.click(await screen.findByRole('button', { name: 'Set up an authenticator app' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(within(dialog).queryByLabelText('Code from your authenticator app')).toBeNull();
    await user.type(within(dialog).getByLabelText('Password'), 'correct horse battery');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm it is you' }));

    const intro = await screen.findByRole('heading', { name: 'Add this account to your app' });
    await waitFor(() => {
      expect(document.activeElement).toBe(intro);
    });
    expect(screen.getByRole('img', { name: /QR code of the set-up key/ })).toBeTruthy();
    expect(sent.find(({ key }) => key === STEP_UP_PASSWORD)?.body).toEqual({
      password: 'correct horse battery',
    });

    await user.type(screen.getByRole('textbox', { name: 'Code from your app' }), '123456');
    await user.click(screen.getByRole('button', { name: 'Confirm and sign out' }));

    await screen.findByRole('heading', { level: 1, name: 'You have been signed out' });
    expect(sent.find(({ key }) => key === CONFIRM)?.body).toEqual({ code: '123456' });
    expect(screen.getByRole('link', { name: 'Sign in again' }).getAttribute('href')).toBe(
      '/northfield/sign-in?notice=security-changed',
    );
  });

  it('says so when the password is not right, and sets nothing up', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      'GET /auth/session': { status: 200, body: applicantSession() },
      'GET /auth/passkeys': noPasskeys,
      [START]: () => problem(403, STEP_UP_NEEDED),
      [STEP_UP_PASSWORD]: problem(401, 'Wrong.'),
    });
    openPortal('/northfield/account');

    await user.click(await screen.findByRole('button', { name: 'Set up an authenticator app' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await user.type(within(dialog).getByLabelText('Password'), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm it is you' }));

    expect((await within(dialog).findAllByText(passwordNotRight)).length).toBeGreaterThan(0);
    expect(sent.filter(({ key }) => key === START)).toHaveLength(1);
    expect(screen.queryByText('Add this account to your app')).toBeNull();
  });
});

describe('an applicant with an authenticator app', () => {
  const withApp = { status: 200, body: applicantSession({ mfa: 'complete' }) };

  it('shows it is on, and offers to replace or remove it and to make backup codes', async () => {
    stubApi({
      'GET /auth/session': withApp,
      'GET /auth/passkeys': noPasskeys,
      [COUNT]: { status: 200, body: { remaining: 3 } },
    });
    openPortal('/northfield/account');

    expect(await screen.findByText('On. You use an authenticator app.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace authenticator app' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove authenticator app' })).toBeTruthy();
    expect(await screen.findByText('You have 3 backup codes left.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make new backup codes' })).toBeTruthy();
  });

  it('removes it after the password and a code, and signs out everywhere', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      'GET /auth/session': withApp,
      'GET /auth/passkeys': noPasskeys,
      [COUNT]: { status: 200, body: { remaining: 0 } },
      [REMOVE]: afterStepUp({ status: 204 }),
      [STEP_UP]: {
        status: 200,
        body: { ...applicantSession({ mfa: 'complete' }), recentAuthUntil: recent() },
      },
    });
    openPortal('/northfield/account');

    await user.click(await screen.findByRole('button', { name: 'Remove authenticator app' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove your authenticator app?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove authenticator app' }));

    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await user.type(within(dialog).getByLabelText('Password'), 'correct horse battery');
    await user.type(within(dialog).getByLabelText('Code from your authenticator app'), '654321');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm it is you' }));

    await screen.findByRole('heading', { level: 1, name: 'You have been signed out' });
    expect(sent.find(({ key }) => key === STEP_UP)?.body).toEqual({
      password: 'correct horse battery',
      code: '654321',
    });
    expect(sent.filter(({ key }) => key === REMOVE)).toHaveLength(2);
  });

  it('shows new backup codes once, until the applicant says they are saved', async () => {
    const user = userEvent.setup();
    const codes = Array.from({ length: 10 }, (_, n) => `abcd${String(n)}-efgh${String(n)}`);
    stubApi({
      'GET /auth/session': {
        status: 200,
        body: { ...applicantSession({ mfa: 'complete' }), recentAuthUntil: recent() },
      },
      'GET /auth/passkeys': noPasskeys,
      [COUNT]: { status: 200, body: { remaining: 0 } },
      [MAKE]: { status: 200, body: { codes } },
    });
    openPortal('/northfield/account');

    await user.click(await screen.findByRole('button', { name: 'Make backup codes' }));

    expect(await screen.findByText('abcd0-efgh0')).toBeTruthy();
  });
});
