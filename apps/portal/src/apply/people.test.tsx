// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who works on an application (#242): the applicant invites a colleague by
// email, and a colleague sees what they may do and can ask to take it over.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { changedSince, openedAts, stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const page = `/northfield/applications/${APPLICATION_ID}/people`;
const route = `/portal/applications/${APPLICATION_ID}/colleagues`;
const draft = application();

const nobody = {
  open: true,
  you: { part: 'applicant', maySubmit: true },
  applicant: { name: 'Ada Lovell', you: true },
  colleagues: [],
  handover: null,
};

const invited = {
  ...nobody,
  colleagues: [
    {
      id: '00000000-0000-4000-8000-000000000a01',
      state: 'invited',
      name: null,
      email: 'sam@example.org',
      maySubmit: true,
      invitedAt: '2026-12-20T10:00:00.000Z',
      acceptedAt: null,
      you: false,
    },
  ],
};

function open(people: object, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(draft).handlers,
    [`GET ${route}`]: ok(people),
    ...extra,
  });
  openPortal(page);
  return sent;
}

describe('who is working on an application', () => {
  it('lets the applicant invite a colleague, who may also submit', async () => {
    const user = userEvent.setup();
    const sent = open(nobody, { [`POST ${route}`]: ok(invited) });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Who is working on this' }),
    ).toBeTruthy();
    expect(await screen.findByText('No one else is working on this yet.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Send the invitation' }));
    expect(await screen.findByText('Enter their email address.', { selector: 'a' })).toBeTruthy();

    await user.type(screen.getByLabelText('Their email address'), 'sam@example.org');
    await user.click(
      screen.getByRole('checkbox', {
        name: 'They can also submit, withdraw and accept for the organisation',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Send the invitation' }));

    expect(await screen.findByText(/We have invited sam@example.org/)).toBeTruthy();
    expect(screen.getByText('Invited')).toBeTruthy();
    expect(sent.filter(({ key }) => key === `POST ${route}`)).toEqual([
      { key: `POST ${route}`, body: { email: 'sam@example.org', maySubmit: true } },
    ]);
  });

  it('shows the list as it is now when it has changed since it was read', async () => {
    const user = userEvent.setup();
    const [sam] = invited.colleagues;
    const as = (maySubmit: boolean, updatedAt: string) => ({
      ...invited,
      colleagues: [{ ...sam, maySubmit, updatedAt }],
    });
    const before = '2026-12-20T10:00:00.000Z';
    const since = '2026-12-21T10:00:00.000Z';
    const change = `PUT ${route}/${sam?.id ?? ''}`;
    let reads = 0;
    let saves = 0;
    open(nobody, {
      [`GET ${route}`]: () => ok((reads += 1) === 1 ? as(true, before) : as(false, since)),
      [change]: () => ((saves += 1) === 1 ? changedSince : ok(as(true, since))),
    });

    await user.click(await screen.findByRole('button', { name: /Stop them submitting/ }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'This has been changed since you opened it',
    );
    await user.click(screen.getByRole('button', { name: /Let them submit/ }));
    expect(
      await screen.findByText('sam@example.org can now submit for the organisation.'),
    ).toBeTruthy();
    expect(openedAts(change)).toEqual([before, since]);
  });

  it('shows a colleague what they may do, and lets them ask to take it over', async () => {
    const user = userEvent.setup();
    const colleague = {
      ...nobody,
      you: { part: 'colleague', maySubmit: false },
      applicant: { name: 'Ada Lovell', you: false },
      colleagues: [
        {
          ...invited.colleagues[0],
          state: 'working',
          name: 'Sam Okafor',
          email: null,
          maySubmit: false,
          acceptedAt: '2026-12-20T11:00:00.000Z',
          you: true,
        },
      ],
    };
    const sent = open(colleague, {
      [`POST /portal/applications/${APPLICATION_ID}/handover`]: ok({
        ...colleague,
        handover: {
          id: '00000000-0000-4000-8000-000000000b01',
          by: 'Sam Okafor',
          byYou: true,
          requestedAt: '2026-12-20T12:00:00.000Z',
        },
      }),
    });

    expect(await screen.findByText('Ada Lovell is the applicant.')).toBeTruthy();
    expect(screen.getByText('Sam Okafor (you)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send the invitation' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Let them submit/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Ask to become the applicant' }));
    expect(
      await screen.findByText('We have asked the funder to make you the applicant.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Withdraw your ask' })).toBeTruthy();
    expect(
      sent.some(({ key }) => key === `POST /portal/applications/${APPLICATION_ID}/handover`),
    ).toBe(true);
  });
});
