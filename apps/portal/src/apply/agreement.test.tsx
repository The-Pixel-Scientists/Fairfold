// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The agreement a funder offers with an award: its terms, conditions and
// payments, the tick before accepting, and accepting once.

import { screen, within } from '@testing-library/react';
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
    {
      id: '00000000-0000-4000-8000-000000000901',
      title: 'Bank details checked',
      reportId: null,
      state: 'open',
    },
  ],
  payments: [{ dueOn: '2027-02-01', amountMinor: 1_000_000, paid: false }],
  closed: false,
};

function open(path: string, agreement: object, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    [`GET /portal/applications/${APPLICATION_ID}/conversations`]: ok({
      conversations: [],
      unreadCount: 0,
    }),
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
    expect(
      await screen.findByText(/The terms of the grant to Eastmere Community Garden from/),
    ).toBeTruthy();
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

  it('says which payment each condition holds back, and what a payment depends on (#800)', async () => {
    const held = { number: 1, dueOn: '2027-02-01', amountMinor: 1_000_000 };
    open(`${home}/agreement`, {
      ...offered,
      conditions: offered.conditions.map((one) => ({ ...one, payment: held, report: null })),
      payments: offered.payments.map((one) => ({ ...one, condition: 'Match funding is agreed' })),
    });
    expect(
      await screen.findByText('Holds back payment 1, £10,000 due 1 February 2027.'),
    ).toBeTruthy();
    expect(screen.getByText('It depends on this: Match funding is agreed')).toBeTruthy();
  });

  const READS = 'ab'.repeat(32);
  const OLD = '00000000-0000-4000-8000-000000000903';
  const signature = {
    id: '00000000-0000-4000-8000-000000000902',
    name: 'Asha Rowe',
    role: 'Chair of trustees',
    // Half past midnight on 2 June in a British summer: still 1 June in UTC.
    signedAt: '2027-06-01T23:30:00.000Z',
    counts: true,
  };
  const forTwo = {
    ...offered,
    agreement: { ...offered.agreement, signaturesNeeded: 2, signatures: [signature] },
    you: { maySign: true, signed: false },
    maySign: 2,
    reads: READS,
  };

  it('asks for a role where two people sign, and sends what was read', async () => {
    const user = userEvent.setup();
    const sent = open(`${home}/agreement`, forTwo, {
      [`POST ${route}/accept`]: ok({
        ...forTwo,
        agreement: { ...forTwo.agreement, state: 'accepted', acceptedAt: '2027-01-06T10:00:00Z' },
        you: { maySign: true, signed: true },
        reads: null,
      }),
    });
    expect(await screen.findByText(/1 signature is still needed/)).toBeTruthy();
    // The day she signed where the funder is, not the day in UTC.
    expect(
      screen.getByText('Asha Rowe, Chair of trustees, signed 2 June 2027 at 12:30am'),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Sign the agreement' }));
    expect(
      await screen.findByText('Enter your role at the organisation, such as chair of trustees.', {
        selector: 'a',
      }),
    ).toBeTruthy();
    await user.type(
      screen.getByRole('textbox', { name: 'Your role at the organisation' }),
      'Treasurer',
    );
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Sign the agreement' }));

    expect(await screen.findByText('Agreement accepted. The funder has been told.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${route}/accept`)?.body).toEqual({
      confirm: true,
      reads: READS,
      role: 'Treasurer',
    });
  });

  it('says what is left to somebody who has signed, and how to add another signer', async () => {
    open(`${home}/agreement`, {
      ...forTwo,
      agreement: {
        ...forTwo.agreement,
        signatures: [{ ...signature, fingerprint: READS }],
        earlier: [{ ...signature, id: OLD, signedAt: '2027-05-30T09:05:00.000Z', counts: false }],
      },
      you: { maySign: true, signed: true, applicant: true },
      maySign: 1,
    });
    expect(await screen.findByText('Waiting for others')).toBeTruthy();
    // Asked of the applicant herself, not said of somebody else (#803).
    expect(screen.getByText(/You need to/)).toBeTruthy();
    expect(screen.queryByText(/The applicant needs to/)).toBeNull();
    expect(screen.getByText(READS)).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Earlier signatures' })).getByText(
        'Asha Rowe, Chair of trustees, signed 30 May 2027 at 10:05am',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/You have signed\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'invite a colleague' }).getAttribute('href')).toBe(
      `${home}/people`,
    );
    expect(screen.queryByRole('button', { name: 'Sign the agreement' })).toBeNull();
  });

  it('shows what an offer that was taken back said, and who signed it (#1075)', async () => {
    const user = userEvent.setup();
    open(`${home}/agreement`, {
      ...forTwo,
      agreement: {
        ...forTwo.agreement,
        // One signature now, so no list of who signs is there to say it.
        signaturesNeeded: 1,
        earlierOffers: [
          {
            offer: 1,
            terms: 'Synthetic: the terms before.',
            signaturesNeeded: 2,
            offeredAt: '2027-05-29T09:05:00.000Z',
            signatures: [{ ...signature, counts: false }],
          },
        ],
      },
    });
    await user.click(await screen.findByText('Terms offered 29 May 2027 at 10:05am'));
    expect(screen.getByText('Synthetic: the terms before.')).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Who signed these terms' })).getByText(
        /^Asha Rowe, Chair of trustees, signed /,
      ),
    ).toBeTruthy();
  });

  it('shows the conditions that were signed where they have changed since', async () => {
    open(`${home}/agreement`, {
      ...forTwo,
      agreement: {
        ...forTwo.agreement,
        state: 'accepted',
        acceptedAt: '2027-01-06T10:00:00Z',
        conditionsSigned: [
          { title: 'Insurance certificate seen', payment: null, report: null },
          {
            title: 'Accounts seen',
            payment: { number: 2, dueOn: '2027-08-01', amountMinor: 400_000 },
            report: 'First report',
          },
        ],
      },
      reads: null,
    });
    expect(
      await screen.findByRole('heading', { name: 'Conditions when it was signed' }),
    ).toBeTruthy();
    expect(screen.getByText('Insurance certificate seen')).toBeTruthy();
    expect(screen.getByText('Holds back every payment.')).toBeTruthy();
    expect(
      screen.getByText(
        'Holds back payment 2, £4,000 due 1 August 2027. Met when First report is accepted.',
      ),
    ).toBeTruthy();
  });

  it('asks somebody with no name on their record to add it before they sign', async () => {
    open(`${home}/agreement`, {
      ...forTwo,
      you: { maySign: true, signed: false, named: false },
    });
    expect((await screen.findByRole('link', { name: 'your details' })).getAttribute('href')).toBe(
      '/northfield/profile',
    );
    expect(screen.queryByRole('button', { name: 'Sign the agreement' })).toBeNull();
  });

  it('offers no signature to somebody who may not submit', async () => {
    open(`${home}/agreement`, { ...forTwo, you: { maySign: false, signed: false } });
    expect(await screen.findByText(/You cannot sign it yourself/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign the agreement' })).toBeNull();
  });
});
