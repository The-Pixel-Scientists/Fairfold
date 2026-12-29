// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending an organisation's profile with an application: offered only where
// the funder takes one, a code shown once, and what is said afterwards.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/profile-request`;
const title = "Send your organisation's profile";

const share = (change: object = {}) => ({
  offered: true,
  sections: ['details', 'people'],
  documents: [
    { code: 'safeguarding_policy', name: 'Safeguarding policy', needed: true },
    { code: null, name: 'Letter from a partner', needed: false },
  ],
  state: 'none',
  opened: false,
  closesOn: null,
  ...change,
});

function open(answer: ReturnType<typeof ok>, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(application()).handlers,
    [`GET ${route}`]: answer,
    ...extra,
  });
  openPortal(home);
  return sent;
}

describe('sending a profile with an application', () => {
  it('says what the funder would like, and shows a code once', async () => {
    const user = userEvent.setup();
    open(ok(share()), {
      [`POST ${route}`]: ok({ code: '01234-56789-ABCDE-FGHJK', closesOn: '2026-12-31' }),
    });

    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText(/You still need to finish this application\.$/)).toBeTruthy();
    expect(screen.getByText('Trustees and people')).toBeTruthy();
    expect(screen.getByText('Letter from a partner, if you have it')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Get a code' }));
    expect(await screen.findByText('01234-56789-ABCDE-FGHJK')).toBeTruthy();
    expect(screen.getByText(/It works once, until 31 December 2026/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get a code' })).toBeNull();
  });

  it('is left out where the funder does not take one, or it cannot be read', async () => {
    open(ok(share({ offered: false, sections: [], documents: [] })));
    expect(await screen.findByRole('heading', { name: 'When you have finished' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });

  it('gives no code while the organisation is answering', async () => {
    open(ok(share({ state: 'open', opened: true, closesOn: '2026-12-31' })));
    expect(await screen.findByText('Your organisation has this request')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Get a code/ })).toBeNull();
  });

  it('offers a newer copy once one has arrived, and says why when it is refused', async () => {
    const user = userEvent.setup();
    const refusal = 'This funder does not take a Fairfold profile with this application.';
    open(ok(share({ state: 'received', opened: true })), {
      [`POST ${route}`]: problem(409, refusal),
    });
    expect(await screen.findByText("We have your organisation's profile")).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Get a code for a newer profile' }));
    expect(await screen.findByText(refusal)).toBeTruthy();
  });

  it('does not say the application is still to finish once it has been sent', async () => {
    stubApi({
      ...signedIn,
      ...applicationServer(
        application({ status: 'submitted', submittedAt: '2026-12-20T10:00:00.000Z' }),
      ).handlers,
      [`GET ${route}`]: ok(share()),
    });
    openPortal(`${home}/submitted`);

    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText(/nothing is sent until somebody there approves it\.$/)).toBeTruthy();
    expect(screen.queryByText(/You still need to finish this application/)).toBeNull();
  });
});
