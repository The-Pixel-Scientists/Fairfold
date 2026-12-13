// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The agreement a funder offers with an award: its terms, conditions and
// payments, the tick before accepting, accepting once, and the link from the
// application, shown only once the agreement is offered.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/agreement`;
const submitted = application({ status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' });

const offered = {
  currency: 'GBP',
  awardMinor: 1_000_000,
  agreement: {
    terms: 'Spend the grant on the project.\nReport each year.',
    state: 'offered',
    offeredAt: '2027-01-04T10:00:00.000Z',
    acceptedAt: null,
  },
  conditions: [
    { id: '00000000-0000-4000-8000-000000000901', title: 'Bank details checked', state: 'open' },
  ],
  payments: [{ dueOn: '2027-02-01', amountMinor: 1_000_000, paid: false }],
  closed: false,
};

function open(path: string, agreement: object, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    [`GET /portal/applications/${APPLICATION_ID}/messages`]: ok({ messages: [], unreadCount: 0 }),
    [`GET /portal/applications/${APPLICATION_ID}/progress-reports`]: ok({ reports: [] }),
    [`GET ${route}`]: ok(agreement),
    ...extra,
  });
  openPortal(path);
  return sent;
}

describe('the grant agreement page', () => {
  it('shows the terms, conditions and payments, and asks for the tick before accepting', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/agreement`, offered, {
      [`POST ${route}/accept`]: ok({
        ...offered,
        agreement: { ...offered.agreement, state: 'accepted', acceptedAt: '2027-01-06T10:00:00Z' },
      }),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Grant agreement' })).toBeTruthy();
    expect(await screen.findByText(/Spend the grant on the project/)).toBeTruthy();
    expect(screen.getByText('Bank details checked')).toBeTruthy();
    expect(screen.getByText('£10,000 due 1 February 2027')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Accept the agreement' }));
    expect(
      await screen.findByText('Tick the box to say your organisation accepts the terms.', {
        selector: 'a',
      }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === `POST ${route}/accept`)).toBe(false);

    await user.click(
      screen.getByRole('checkbox', {
        name: 'I can accept these terms for my organisation, and I do',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Accept the agreement' }));

    expect(await screen.findByText('Agreement accepted. The funder has been told.')).toBeTruthy();
    expect(screen.getByText('Accepted on 6 January 2027')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept the agreement' })).toBeNull();
    expect(sent.filter(({ key }) => key === `POST ${route}/accept`)).toEqual([
      { key: `POST ${route}/accept`, body: { confirm: true } },
    ]);
  });

  it('is linked from the application once offered, marked to accept', async () => {
    open(home, offered);
    expect(await screen.findByRole('link', { name: 'Grant agreement, to accept' })).toBeTruthy();
  });

  it('is not linked from the application before it is offered', async () => {
    open(home, { ...offered, agreement: null });
    expect(await screen.findByRole('heading', { level: 1, name: 'Your application' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Grant agreement/ })).toBeNull();
  });
});
