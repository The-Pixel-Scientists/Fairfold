// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The accounts payments are read from, and the files taken in from giving
// sites that have none to connect.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  fundraisingMessages,
  fundraisingRefusals,
  paymentProblemLabels,
  type PaymentFile,
  type PaymentSource,
} from '../contracts/index.ts';
import {
  formReads,
  fundraiser,
  id,
  ok,
  open,
  refused,
  session,
  stubFetch,
  TODAY,
  winter,
} from './harness.test.tsx';

const SOURCE = id(100);
const KEY = ['rk', 'live', 'synthetic0123456789'].join('_');
const recorder = session('fundraising.gifts.manage');

const source = (change: Partial<PaymentSource> = {}): PaymentSource => ({
  id: SOURCE,
  kind: 'stripe',
  name: 'Website donations',
  accountName: null,
  practice: false,
  madeUp: false,
  status: 'working',
  problem: null,
  startOn: '2026-10-01',
  method: { key: 'platform', label: 'Online giving page' },
  campaign: winter,
  fund: null,
  recordsKnown: false,
  receipts: false,
  readTo: '2026-12-22T02:00:00.000Z',
  checkedAt: '2026-12-22T02:00:00.000Z',
  waiting: 3,
  updatedAt: '2026-12-01T09:00:00.000Z',
  ...change,
});

const sources = (list: PaymentSource[], canKeepKeys = true) => ({
  'GET /payment-sources': ok({ sources: list, canKeepKeys }),
});
const read = (change: Partial<PaymentSource> = {}) => ({
  [`GET /payment-sources/${SOURCE}`]: ok(source(change)),
  [`GET /payment-sources/${SOURCE}/history`]: ok({ events: [], nextCursor: null }),
});

describe('the payment services', () => {
  it('say how each one stands', async () => {
    stubFetch(
      sources([
        source(),
        source({
          id: id(101),
          kind: 'gocardless',
          name: 'Friends',
          practice: true,
          status: 'stopped',
          problem: 'key_refused',
          waiting: 0,
          checkedAt: null,
        }),
      ]),
    );
    open('/fundraising/payment-services', fundraiser);
    const website = within(await screen.findByRole('row', { name: /^Website donations/ }));
    expect(website.getByText('Working')).toBeTruthy();
    expect(website.getByText('3')).toBeTruthy();
    const friends = within(screen.getByRole('row', { name: /^Friends/ }));
    expect(friends.getByText('Stopped')).toBeTruthy();
    expect(friends.getByText('Practice payments')).toBeTruthy();
    expect(friends.getByText('Not yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Connect a service' })).toBeTruthy();
  });

  it('cannot be connected on a server that keeps no keys, and it says who can change that', async () => {
    stubFetch(sources([], false));
    open('/fundraising/payment-services', fundraiser);
    expect(await screen.findByText(fundraisingRefusals.sourceNoKeys)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Connect a service' })).toBeNull();
    // A file needs no key.
    expect(screen.getByRole('link', { name: 'Take in a giving site’s file' })).toBeTruthy();
  });

  it('offer a member who may only look nothing to do', async () => {
    stubFetch(sources([]));
    open('/fundraising/payment-services', session());
    expect(await screen.findByText('No service is connected')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Connect a service' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Take in a giving site’s file' })).toBeNull();
  });
});

describe('connecting a payment service', () => {
  it('sends the key once, with what its gifts are recorded with', async () => {
    const sent = stubFetch({
      ...formReads,
      ...sources([]),
      ...read({ status: 'new', checkedAt: null, readTo: null, waiting: 0 }),
      'POST /payment-sources': ok(source(), 201),
    });
    open('/fundraising/payment-services/new', fundraiser);
    await userEvent.type(await screen.findByLabelText('Name'), 'Website donations');
    const secret = screen.getByLabelText<HTMLInputElement>('Restricted key');
    expect(secret.type).toBe('password');
    await userEvent.type(secret, KEY);
    await userEvent.selectOptions(screen.getByLabelText(/^Campaign/), winter.name);
    await userEvent.click(
      screen.getByLabelText('Record a payment by itself when we already know the donor'),
    );
    await userEvent.click(
      screen.getByLabelText('Email the donor a receipt when their payment is recorded as a gift'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Connect it' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Website donations' }),
    ).toBeTruthy();
    expect(sent.to('POST /payment-sources')).toEqual([
      {
        kind: 'stripe',
        name: 'Website donations',
        accountName: null,
        secret: KEY,
        practice: false,
        startOn: TODAY,
        methodKey: 'card',
        campaignId: winter.id,
        fundId: null,
        recordsKnown: true,
        receipts: true,
      },
    ]);
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('starts each service with its usual way of giving, until another is chosen', async () => {
    stubFetch({ ...formReads, ...sources([]) });
    open('/fundraising/payment-services/new', fundraiser);
    const way = await screen.findByLabelText<HTMLSelectElement>(/^How they were paid/);
    const service = screen.getByLabelText('Service');
    expect(way.value).toBe('card');
    await userEvent.selectOptions(service, 'GoCardless');
    expect(way.value).toBe('direct_debit');
    await userEvent.selectOptions(way, 'platform');
    await userEvent.selectOptions(service, 'PayPal');
    expect(way.value).toBe('platform');
  });

  it('offers no gifts and no receipts for a practice key', async () => {
    stubFetch({ ...formReads, ...sources([]) });
    open('/fundraising/payment-services/new', fundraiser);
    const automatic = 'Record a payment by itself when we already know the donor';
    expect(await screen.findByLabelText(automatic)).toBeTruthy();
    await userEvent.type(
      screen.getByLabelText('Restricted key'),
      ['rk', 'test', 'synthetic0123456789'].join('_'),
    );
    expect(screen.queryByLabelText(automatic)).toBeNull();
    expect(screen.getByText(/^Payments from a practice account never become gifts\./)).toBeTruthy();
  });

  it('asks once for a key that was left out', async () => {
    stubFetch({ ...formReads, ...sources([]) });
    open('/fundraising/payment-services/new', fundraiser);
    await userEvent.type(await screen.findByLabelText('Name'), 'Website donations');
    await userEvent.click(screen.getByRole('button', { name: 'Connect it' }));
    // Beside the box, and in the list at the top.
    expect(await screen.findAllByText(fundraisingMessages.sourceSecret)).toHaveLength(2);
  });

  it('asks each service for its own kind of key, and says beside it what is wrong', async () => {
    const sent = stubFetch({ ...formReads, ...sources([]) });
    open('/fundraising/payment-services/new', fundraiser);
    await userEvent.type(await screen.findByLabelText('Restricted key'), KEY);
    // Only PayPal's key does not say whether it is for practice.
    expect(screen.queryByLabelText('This is a sandbox account, for practice')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Service'), 'PayPal');
    expect(screen.getByLabelText('Client ID')).toBeTruthy();
    expect(screen.getByLabelText('This is a sandbox account, for practice')).toBeTruthy();
    // The key for the other service does not carry over.
    const secret = screen.getByLabelText<HTMLInputElement>('Secret');
    expect(secret.value).toBe('');
    await userEvent.type(secret, 'too-short');
    await userEvent.click(screen.getByRole('button', { name: 'Connect it' }));
    expect((await screen.findAllByText(fundraisingMessages.sourceName)).length).toBe(2);
    expect(screen.getAllByText(fundraisingMessages.sourceSecret).length).toBe(2);
    expect(screen.getAllByText(fundraisingMessages.sourceAccountName).length).toBe(2);
    expect(sent.to('POST /payment-sources')).toEqual([]);
  });

  it('keeps what was typed when the server refuses it', async () => {
    stubFetch({
      ...formReads,
      ...sources([]),
      'POST /payment-sources': refused(fundraisingRefusals.sourceNameTaken),
    });
    open('/fundraising/payment-services/new', fundraiser);
    await userEvent.type(await screen.findByLabelText('Name'), 'Website donations');
    await userEvent.type(screen.getByLabelText('Restricted key'), KEY);
    await userEvent.click(screen.getByRole('button', { name: 'Connect it' }));
    expect(await screen.findByText(fundraisingRefusals.sourceNameTaken)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Website donations');
  });

  it('is changed without asking for the key again', async () => {
    const sent = stubFetch({
      ...formReads,
      ...sources([source()]),
      ...read({ name: 'Online' }),
      [`PUT /payment-sources/${SOURCE}`]: ok(source({ name: 'Online' })),
    });
    open(`/fundraising/payment-services/${SOURCE}/change`, fundraiser);
    const name = await screen.findByLabelText('Name');
    expect(screen.queryByLabelText('Restricted key')).toBeNull();
    await userEvent.clear(name);
    await userEvent.type(name, 'Online');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Online' })).toBeTruthy();
    expect(sent.to(`PUT /payment-sources/${SOURCE}`)).toEqual([
      {
        name: 'Online',
        methodKey: 'platform',
        campaignId: winter.id,
        fundId: null,
        recordsKnown: false,
        receipts: false,
      },
    ]);
  });

  it('is not here for one that was never connected', async () => {
    stubFetch({ ...formReads, ...sources([]) });
    open(`/fundraising/payment-services/${SOURCE}/change`, fundraiser);
    expect(await screen.findByText('This connection is not here')).toBeTruthy();
  });

  it('is not offered to a member who does not set Fundraising up', async () => {
    stubFetch({ ...formReads, ...sources([]) });
    open('/fundraising/payment-services/new', recorder);
    expect(
      await screen.findByText('You can view payment services and not change them.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Restricted key')).toBeNull();
  });
});

describe('a payment service', () => {
  it('is asked for payments, and says it is asking', async () => {
    const sent = stubFetch({
      ...read(),
      [`POST /payment-sources/${SOURCE}/read`]: ok(source()),
    });
    open(`/fundraising/payment-services/${SOURCE}`, fundraiser);
    const link = await screen.findByRole('link', { name: 'Check 3 payments' });
    expect(link.getAttribute('href')).toBe(`/fundraising/payments?source=${SOURCE}`);
    await userEvent.click(screen.getByRole('button', { name: 'Read it now' }));
    expect(await screen.findByText(/^Asking now\./)).toBeTruthy();
    expect(sent.to(`POST /payment-sources/${SOURCE}/read`)).toHaveLength(1);
  });

  it('that refused its key takes another, once whoever asks has confirmed who they are', async () => {
    const stopped = { status: 'stopped', problem: 'key_refused' } as const;
    let asked = 0;
    const held = { ...fundraiser.activeMembership, roles: ['fundraiser'] };
    const sent = stubFetch({
      ...read(stopped),
      [`POST /payment-sources/${SOURCE}/key`]: () =>
        asked++ === 0
          ? {
              status: 403,
              body: {
                type: 'about:blank',
                title: 'Refused',
                status: 403,
                detail: 'Confirm it is you again, then try again.',
                requestId: 'test',
              },
            }
          : ok(source({ status: 'new' })),
      'POST /api/auth/step-up': ok({
        ...fundraiser,
        app: 'console',
        user: { id: id(901), email: 'ada@example.org' },
        recentAuthUntil: fundraiser.expiresAt,
        activeMembership: held,
        memberships: [held],
      }),
    });
    open(`/fundraising/payment-services/${SOURCE}`, fundraiser);
    expect(await screen.findByText(paymentProblemLabels.key_refused)).toBeTruthy();
    // There is no use in asking with a key it refused.
    expect(screen.queryByRole('button', { name: 'Read it now' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'New key' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Enter a new key' }));
    await userEvent.type(dialog.getByLabelText('Restricted key'), KEY);
    await userEvent.click(dialog.getByRole('button', { name: 'Save and try it' }));
    await userEvent.type(await screen.findByLabelText(/Password/), 'a synthetic password');
    await userEvent.type(screen.getByLabelText(/code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /Confirm|Continue/ }));
    expect(await screen.findByText('New key saved. Trying it now.')).toBeTruthy();
    expect(screen.queryByText(paymentProblemLabels.key_refused)).toBeNull();
    const key = { accountName: null, secret: KEY, practice: false };
    expect(sent.to(`POST /payment-sources/${SOURCE}/key`)).toEqual([key, key]);
  });

  it('is disconnected, and then offers nothing more', async () => {
    const sent = stubFetch({
      ...read(),
      [`POST /payment-sources/${SOURCE}/end`]: ok(source({ status: 'ended' })),
    });
    open(`/fundraising/payment-services/${SOURCE}`, fundraiser);
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Disconnect Website donations' }),
    );
    expect(sent.to(`POST /payment-sources/${SOURCE}/end`)).toEqual([]);
    await userEvent.click(dialog.getByRole('button', { name: 'Disconnect it' }));
    expect(await screen.findByText('Disconnected.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New key' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Change' })).toBeNull();
  });

  it('for practice says that no money has moved, and is only read by most members', async () => {
    stubFetch(read({ practice: true, waiting: 0 }));
    open(`/fundraising/payment-services/${SOURCE}`, session());
    expect(await screen.findByText('These are practice payments')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read it now' })).toBeNull();
  });
});

describe('a file from a giving site', () => {
  const csv = [
    'Donation Reference,Donation Date,Donor First Name,Donor Last Name,Donor Email,Donation Amount,Gift Aid Amount,Fee,Payment Reference,Payment Date',
    'D1,01/12/2026,Ada,Morgan,ada@example.org,20.00,5.00,0.60,P7,08/12/2026',
    'D2,02/12/2026,,,,10.00,,0.30,P7,08/12/2026',
    'D3,soon,Bo,Ali,,5.00,,0.20,P7,08/12/2026',
  ].join('\n');
  const asked = {
    ...formReads,
    'GET /payment-files': ok({
      files: [
        {
          id: id(110),
          fileName: 'november.csv',
          platform: 'enthuse',
          taken: 44,
          at: '2026-12-01T10:00:00.000Z',
        },
      ],
    }),
  };
  const PAGE = '/fundraising/payments/file';
  const choose = async (text: string, name = 'december.csv') => {
    await userEvent.upload(
      await screen.findByLabelText('CSV file'),
      new File([text], name, { type: 'text/csv' }),
    );
  };

  it('is looked over, held against the bank, and then taken in', async () => {
    const sent = stubFetch({
      ...asked,
      'POST /payment-files': ok(
        {
          id: id(111),
          fileName: 'december.csv',
          platform: 'justgiving',
          taken: 2,
          at: '2026-12-22T10:00:00.000Z',
        },
        201,
      ),
    });
    open(PAGE, recorder);
    expect(await screen.findByText('november.csv')).toBeTruthy();
    await choose(csv);
    expect((await screen.findByLabelText<HTMLSelectElement>('Amount before fees')).value).toBe('5');
    await userEvent.click(screen.getByRole('button', { name: 'Read the file' }));

    expect(await screen.findByText('2 payments, £30 before fees')).toBeTruthy();
    expect(screen.getByText(/£5 of Gift Aid the site claimed\. £0\.90 in fees\./)).toBeTruthy();
    expect(screen.getByText('Line 4: “soon” is not a day we can read.')).toBeTruthy();
    // What the bank should show: £30, and £5 of Gift Aid, less 90p in fees.
    expect(screen.getByRole('row', { name: /8 December 2026 P7 2 £34\.10/ })).toBeTruthy();
    expect(sent.to('POST /payment-files')).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Take in 2 rows' }));
    expect(await screen.findByText('2 rows taken in from december.csv')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Say whose the payments are' })).toBeTruthy();
    const [body] = sent.to('POST /payment-files') as [PaymentFile];
    expect(body).toMatchObject({
      platform: 'justgiving',
      methodKey: 'platform',
      claimsGiftAid: true,
      rows: [
        {
          reference: 'D1',
          amountMinor: 2_000,
          giftAidMinor: 500,
          feeMinor: 60,
          payerName: 'Ada Morgan',
          payout: { reference: 'P7', on: '2026-12-08' },
        },
        { reference: 'D2', amountMinor: 1_000, giftAidMinor: 0 },
      ],
    });
  });

  it('goes back to the form as it was left, and shows a refusal without losing the file', async () => {
    stubFetch({ ...asked, 'POST /payment-files': refused(fundraisingRefusals.fileTaken) });
    open(PAGE, recorder);
    await choose(csv);
    await userEvent.selectOptions(await screen.findByLabelText(/^Campaign/), winter.name);
    await userEvent.click(screen.getByRole('button', { name: 'Read the file' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Take in 2 rows' }));
    expect(await screen.findByText(fundraisingRefusals.fileTaken)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Choose the file again' }));
    expect(screen.getByLabelText<HTMLSelectElement>(/^Campaign/).value).toBe(winter.id);
    expect(screen.getByLabelText<HTMLSelectElement>('Amount before fees').value).toBe('5');
  });

  it('leaves Gift Aid to the charity where the site does not claim it', async () => {
    const sent = stubFetch({ ...asked, 'POST /payment-files': refused('No.') });
    open(PAGE, recorder);
    await choose(csv);
    await userEvent.click(await screen.findByLabelText('JustGiving claims the Gift Aid'));
    await userEvent.click(screen.getByRole('button', { name: 'Read the file' }));
    expect(await screen.findByText('2 payments, £30 before fees')).toBeTruthy();
    expect(screen.queryByText(/of Gift Aid the site claimed/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Take in 2 rows' }));
    await waitFor(() => {
      expect(sent.to('POST /payment-files')).toMatchObject([
        { claimsGiftAid: false, rows: [{ giftAidMinor: 0 }, { giftAidMinor: 0 }] },
      ]);
    });
  });

  it('can say which day money in no named payout reached the bank', async () => {
    const sent = stubFetch({ ...asked, 'POST /payment-files': refused('No.') });
    open(PAGE, recorder);
    await choose('Reference,Date,Amount,Gift Aid,Net\nG1,01/12/2026,20.00,5.00,24.40');
    await userEvent.click(await screen.findByRole('button', { name: 'Read the file' }));
    expect(await screen.findByText(/These come to £24\.40/)).toBeTruthy();
    expect(screen.getByText(/Gift Aid has to come in with a payout or a day here/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Day'), '8');
    await userEvent.type(screen.getByLabelText('Month'), '12');
    await userEvent.type(screen.getByLabelText('Year'), '2026');
    await userEvent.click(screen.getByRole('button', { name: 'Take in 1 row' }));
    await waitFor(() => {
      expect(sent.to('POST /payment-files')).toMatchObject([
        {
          rows: [{ giftAidMinor: 500, payout: { reference: '2026-12-08 G1', on: '2026-12-08' } }],
        },
      ]);
    });
  });

  it('in a currency the organisation does not use is refused when it is read', async () => {
    const sent = stubFetch(asked);
    open(PAGE, recorder);
    await choose('Reference,Date,Amount,Currency\nG1,01/12/2026,20.00,SEK');
    await userEvent.click(await screen.findByRole('button', { name: 'Read the file' }));
    expect(
      (await screen.findAllByText(/This file is in SEK, which your organisation does not use/))[0],
    ).toBeTruthy();
    expect(sent.to('POST /payment-files')).toEqual([]);
  });

  it('with no payouts in it says the bank cannot be matched from it', async () => {
    stubFetch(asked);
    open(PAGE, recorder);
    await choose('Reference,Date,Amount\nG1,01/12/2026,20.00');
    await userEvent.click(screen.getByRole('button', { name: 'Read the file' }));
    expect(await screen.findByText('No payouts in this file')).toBeTruthy();
  });

  it('says why it cannot be used', async () => {
    stubFetch(asked);
    open(PAGE, recorder);
    const submit = await screen.findByRole('button', { name: 'Read the file' });
    await userEvent.click(submit);
    expect((await screen.findAllByText('Choose the file to take in.')).length).toBe(2);
    await choose('Something,Date,Amount\nG1,soon,20.00');
    await userEvent.click(submit);
    expect((await screen.findAllByText('Choose the column it is in.')).length).toBeGreaterThan(0);
    await userEvent.selectOptions(
      screen.getByLabelText('Payment reference'),
      'Column 1: Something',
    );
    await userEvent.click(submit);
    expect((await screen.findAllByText(/^No row could be read\. On line 2/)).length).toBe(2);
  });

  it('is not offered to a member who may only look', async () => {
    stubFetch(asked);
    open(PAGE, session());
    expect(await screen.findByText('You can view gifts and not change them.')).toBeTruthy();
    expect(screen.queryByLabelText('CSV file')).toBeNull();
  });
});
