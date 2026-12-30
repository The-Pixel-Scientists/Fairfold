// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments to check, and what reached the bank.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  fundraisingMessages,
  fundraisingRefusals,
  type Deposit,
  type DepositRow,
  type PaymentList,
  type PaymentRow,
  type PaymentSource,
} from '../contracts/index.ts';
import {
  ada,
  choices,
  formReads,
  fundraiser,
  GIFT,
  giftRow,
  id,
  ok,
  open,
  page,
  PROMISE,
  refused,
  session,
  stubFetch,
  TODAY,
  trust,
  winter,
} from './harness.test.tsx';

const recorder = session('fundraising.gifts.manage');
const website = { id: id(100), name: 'Website donations' };
const DEPOSIT = id(101);

const unknown = {
  donor: null,
  by: 'none',
  promiseId: null,
  same: null,
  campaign: null,
  fund: null,
} as const;

const payment = (n: number, change: Partial<PaymentRow> = {}): PaymentRow => ({
  id: id(200 + n),
  platform: 'stripe',
  source: website,
  kind: 'payment',
  status: 'waiting',
  takenOn: '2026-12-10',
  amountMinor: 2_500,
  feeMinor: 55,
  currency: 'GBP',
  payerName: '',
  payerEmail: '',
  detail: '',
  reference: `txn_${String(n)}`,
  gift: null,
  payout: null,
  beforeStart: false,
  match: unknown,
  back: null,
  ...change,
});

const brief = {
  id: GIFT,
  donor: ada,
  receivedOn: '2026-12-09',
  amountMinor: 4_000,
  currency: 'GBP' as const,
};

const listed = (payments: PaymentRow[], change: Partial<PaymentList> = {}) =>
  ok({ ...page, payments, total: payments.length, connected: true, ...change });

const reads = {
  ...formReads,
  'GET /payment-sources': ok({ sources: [], canKeepKeys: true }),
};
const from = (amount: string) =>
  screen.getByRole<HTMLSelectElement>('combobox', {
    name: `Record ${amount} on 10 December 2026 as from`,
  });

describe('payments to check', () => {
  it('start from whose each probably is, and are recorded as a person leaves them', async () => {
    let left: PaymentRow[] = [
      payment(1, {
        match: { ...unknown, donor: ada, by: 'email', promiseId: PROMISE, campaign: winter },
      }),
      payment(2, {
        amountMinor: 3_000,
        payerName: 'Oona Tweddle',
        payerEmail: 'oona@example.org',
      }),
      payment(3, { amountMinor: 1_000, payerName: 'A Friend' }),
      payment(4, {
        amountMinor: 4_000,
        match: { ...unknown, donor: ada, by: 'name', same: brief },
      }),
    ];
    const sent = stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': () => listed(left),
      'POST /gift-payments/record': () => {
        left = [];
        return ok({ payments: 3 });
      },
      [`POST /gift-payments/${id(204)}/match`]: ok(payment(4, { status: 'recorded' })),
    });
    open('/fundraising/payments', recorder);
    expect(await screen.findByText('Same email address')).toBeTruthy();
    expect(screen.getByText('Counts towards what they promised')).toBeTruthy();
    expect(from('£25').value).toBe('found');
    expect(from('£30').value).toBe('new');
    // Nobody can be added from a name with no address.
    expect(from('£10').value).toBe('unnamed');
    expect(from('£40').value).toBe('same');
    expect(screen.getByText('Looks recorded already')).toBeTruthy();

    // There is nothing to record until something is chosen.
    expect(screen.queryByRole('button', { name: /^Record/ })).toBeNull();

    for (const amount of ['£25', '£30', '£10', '£40']) {
      await userEvent.click(
        screen.getByRole('checkbox', { name: `Choose ${amount} on 10 December 2026` }),
      );
    }
    await userEvent.click(screen.getByRole('button', { name: 'Record 4 gifts' }));
    expect(
      await screen.findByText('3 gifts recorded. 1 payment matched to a gift you had.'),
    ).toBeTruthy();
    expect(await screen.findByText('Every payment has been checked.')).toBeTruthy();
    const nobody = { donorId: null, newDonor: null, promiseId: null, campaignId: null };
    expect(sent.to('POST /gift-payments/record')).toMatchObject([
      {
        payments: [
          {
            paymentId: id(201),
            donorId: ada.id,
            newDonor: null,
            promiseId: PROMISE,
            campaignId: winter.id,
          },
          {
            ...nobody,
            paymentId: id(202),
            newDonor: { firstName: 'Oona', lastName: 'Tweddle', email: 'oona@example.org' },
          },
          { ...nobody, paymentId: id(203) },
        ],
      },
    ]);
    expect(sent.to(`POST /gift-payments/${id(204)}/match`)).toEqual([{ giftId: GIFT }]);
  });

  it('take a campaign that somebody chooses, and keep it until they are recorded', async () => {
    const sent = stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': listed([payment(1)]),
      'POST /gift-payments/record': ok({ payments: 1 }),
    });
    open('/fundraising/payments', recorder);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Choose somebody else, or what it is for: £/ }),
    );
    const dialog = within(await screen.findByRole('dialog', { name: '£25 on 10 December 2026' }));
    await userEvent.selectOptions(dialog.getByLabelText(/^Campaign/), winter.name);
    await userEvent.click(dialog.getByRole('button', { name: 'Use these' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.to('POST /gift-payments/record')).toEqual([]);
    // What was chosen is on the row, so nobody has to open it again to be sure.
    expect(screen.getByText(`Campaign: ${winter.name}`)).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Choose £25/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Record 1 gift' }));
    await screen.findByText('1 gift recorded.');
    expect(sent.to('POST /gift-payments/record')).toMatchObject([
      { payments: [{ paymentId: id(201), donorId: null, campaignId: winter.id }] },
    ]);
  });

  it('say when they are from before the service was read, so may be recorded already', async () => {
    stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': listed([payment(1, { beforeStart: true }), payment(2)]),
    });
    open('/fundraising/payments', recorder);
    expect(await screen.findAllByText('From before you started')).toHaveLength(1);
  });

  it('can be matched to a gift that somebody picks', async () => {
    const mine = giftRow({ id: GIFT, amountMinor: 2_500, reference: 'Card 7' });
    const sent = stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': listed([payment(1)]),
      [`GET /gifts?show=all&payment=${id(201)}`]: ok({
        ...page,
        gifts: [mine],
        total: 1,
        totals: [],
      }),
      [`POST /gift-payments/${id(201)}/match`]: ok(payment(1, { status: 'recorded' })),
    });
    open('/fundraising/payments', recorder);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Choose a gift you have recorded: £/ }),
    );
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Match £25 on 10 December 2026' }),
    );
    const choice = await dialog.findByLabelText(/^The gift/);
    await userEvent.click(dialog.getByRole('button', { name: 'Use this gift' }));
    expect(
      (await dialog.findAllByText('Choose the gift this payment was.')).length,
    ).toBeGreaterThan(0);
    await userEvent.selectOptions(choice, GIFT);
    await userEvent.click(dialog.getByRole('button', { name: 'Use this gift' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(from('£25').value).toBe('same');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Choose £25/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Record 1 gift' }));
    await screen.findByText('1 payment matched to a gift you had.');
    expect(sent.to(`POST /gift-payments/${id(201)}/match`)).toEqual([{ giftId: GIFT }]);
    expect(sent.to('POST /gift-payments/record')).toEqual([]);
  });

  it('say when they are due in the bank, and which payout they are in', async () => {
    stubFetch({
      ...reads,
      [`GET /gift-payments?show=waiting&payout=${DEPOSIT}`]: listed([
        payment(1, { payout: { id: DEPOSIT, on: '2026-12-31', coming: true } }),
      ]),
    });
    open(`/fundraising/payments?payout=${DEPOSIT}`, recorder);
    expect(await screen.findByRole('link', { name: 'Due 31 December 2026' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go back to it' }).getAttribute('href')).toBe(
      `/fundraising/bank/${DEPOSIT}`,
    );
  });

  it('that went back say what they do to the gift, and to its Gift Aid', async () => {
    const back = { gift: brief, leftMinor: 0, claimed: false };
    const sent = stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': listed([
        payment(1, {
          kind: 'refund',
          amountMinor: -4_000,
          match: null,
          back: { ...back, effect: 'take_out', claimed: true },
        }),
        payment(2, {
          kind: 'refund',
          amountMinor: -1_000,
          match: null,
          back: { ...back, effect: 'reduce', leftMinor: 3_000 },
        }),
        payment(3, {
          kind: 'dispute',
          amountMinor: -500,
          match: null,
          back: { ...back, gift: null, effect: 'payment_first' },
        }),
      ]),
      'POST /gift-payments/give-back': ok({ payments: 1 }),
      'POST /gift-payments/leave-out': ok({ payments: 1 }),
    });
    open('/fundraising/payments', recorder);
    const row = (amount: string) => {
      const box = screen.getByRole('checkbox', {
        name: (name) => name.startsWith('Choose ') && name.includes(`${amount} on`),
      });
      return within(box.closest('tr') as HTMLElement);
    };
    await screen.findAllByRole('checkbox');
    expect(
      row('40').getByText('Gift Aid was claimed on it, so your next claim gives that tax back.'),
    ).toBeTruthy();
    expect(row('40').getByRole('link', { name: '£40 from Ada Morgan' })).toBeTruthy();
    expect(row('10').getByText(/^Leaves £30 of the gift of/)).toBeTruthy();
    expect(row('5').getByText('Check the payment it belongs to first.')).toBeTruthy();
    expect(row('5').getByText('Taken back by the bank')).toBeTruthy();

    await userEvent.click(row('40').getByRole('checkbox'));
    // A refund is not a gift to record.
    expect(screen.getByRole('button', { name: 'Record 0 gifts' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Put 1 gift right' }));
    expect(await screen.findByText('1 gift put right.')).toBeTruthy();
    expect(sent.to('POST /gift-payments/give-back')).toEqual([{ paymentIds: [id(201)] }]);
  });

  it('that went back from a gift recorded by hand can be told which gift', async () => {
    const waiting = payment(1, {
      kind: 'refund',
      amountMinor: -4_000,
      match: null,
      back: { gift: null, leftMinor: 0, claimed: false, effect: 'unknown' },
    });
    let left = [waiting];
    const offered = (n: number) =>
      ok({ ...page, gifts: [giftRow({ id: GIFT })], total: n, totals: [] });
    const sent = stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': () => listed(left),
      [`GET /gifts?show=all&payment=${waiting.id}`]: offered(30),
      [`GET /gifts?q=Morgan&show=all&payment=${waiting.id}`]: offered(1),
      [`POST /gift-payments/${waiting.id}/match`]: () => {
        left = [];
        return ok({ ...waiting, status: 'recorded' });
      },
    });
    open('/fundraising/payments', recorder);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Choose the gift it went back from' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByRole('combobox', { name: /^The gift/ });
    await userEvent.click(dialog.getByRole('button', { name: 'Put this gift right' }));
    expect(
      dialog.getAllByText('Choose the gift this money went back from.').length,
    ).toBeGreaterThan(0);
    await userEvent.type(
      dialog.getByRole('textbox', { name: /^Find the gift by its donor or reference/ }),
      'Morgan',
    );
    // The search is what shortens the list.
    await dialog.findByText('Latest first.');
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /^The gift/ }), GIFT);
    await userEvent.click(dialog.getByRole('button', { name: 'Put this gift right' }));
    expect(await screen.findByText('1 gift put right.')).toBeTruthy();
    expect(sent.to(`POST /gift-payments/${waiting.id}/match`)).toEqual([{ giftId: GIFT }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('that were dealt with can be put right', async () => {
    const shown = 'GET /gift-payments?show=all';
    const sent = stubFetch({
      ...reads,
      [shown]: listed([
        payment(1, { status: 'recorded', match: null, gift: { ...brief, amountMinor: 2_500 } }),
        payment(2, { status: 'left_out', match: null, amountMinor: 900 }),
      ]),
      'POST /gift-payments/leave-out': ok({ payments: 1 }),
      [`POST /gift-payments/${id(202)}/bring-back`]: ok(payment(2)),
    });
    open('/fundraising/payments?show=all', recorder);
    // Nothing waits, so there is nothing to choose.
    await userEvent.click(await screen.findByRole('button', { name: 'It was not a gift' }));
    expect(
      await screen.findByText('The gift was taken out, and the payment is marked as not a gift.'),
    ).toBeTruthy();
    expect(sent.to('POST /gift-payments/leave-out')).toEqual([
      { paymentIds: [id(201)], takeOut: true },
    ]);
    expect(screen.queryByRole('button', { name: /^Record/ })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Check it again' }));
    expect(await screen.findByText('It is back on the list to check.')).toBeTruthy();
  });

  it('say so when a colleague got there first', async () => {
    stubFetch({
      ...reads,
      'GET /gift-payments?show=waiting': listed([payment(1)]),
      'POST /gift-payments/record': refused(fundraisingRefusals.paymentDone),
    });
    open('/fundraising/payments', recorder);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Choose £25/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Record 1 gift' }));
    expect(await screen.findByText(fundraisingRefusals.paymentDone)).toBeTruthy();
  });

  it('can be shown from one service, where there are several', async () => {
    const source = (n: number, name: string) =>
      ({ id: id(100 + n), name }) satisfies Partial<PaymentSource>;
    const other = id(102);
    const sent = stubFetch({
      ...reads,
      'GET /payment-sources': ok({
        sources: [source(0, website.name), source(2, 'PayPal')].map((some) => ({
          kind: 'stripe',
          accountName: null,
          practice: false,
          madeUp: false,
          status: 'working',
          problem: null,
          startOn: '2026-01-01',
          method: { key: 'platform', label: 'Online giving page' },
          campaign: null,
          fund: null,
          recordsKnown: false,
          receipts: false,
          readTo: null,
          checkedAt: null,
          waiting: 0,
          updatedAt: '2026-12-01T09:00:00.000Z',
          ...some,
        })),
        canKeepKeys: true,
      }),
      'GET /gift-payments?show=waiting': listed([payment(1)]),
      [`GET /gift-payments?show=waiting&source=${other}`]: listed([]),
    });
    open('/fundraising/payments', recorder);
    await userEvent.selectOptions(await screen.findByLabelText('From'), 'PayPal');
    expect(await screen.findByText('Every payment has been checked.')).toBeTruthy();
    expect(sent.to(`GET /gift-payments?show=waiting&source=${other}`)).toHaveLength(1);
  });

  it('offer a way to start where nothing is connected, and only what the member may do', async () => {
    stubFetch({ ...reads, 'GET /gift-payments?show=waiting': listed([], { connected: false }) });
    open('/fundraising/payments', recorder);
    expect(await screen.findByText('No payments have come in yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Take in a giving site’s file' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Connect a payment service' })).toBeNull();
  });

  it('are not asked for by a member who does not record gifts', async () => {
    const sent = stubFetch(reads);
    open('/fundraising/payments', session());
    expect(await screen.findByText('Payments are for people who record gifts')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Take in a file' })).toBeNull();
    expect(sent.to('GET /gift-payments?show=waiting')).toEqual([]);
  });
});

const depositRow = (change: Partial<DepositRow> = {}): DepositRow => ({
  id: DEPOSIT,
  kind: 'payout',
  platform: 'stripe',
  source: website,
  arrivedOn: '2026-12-15',
  amountMinor: 11_840,
  currency: 'GBP',
  reference: 'STRIPE',
  state: 'open',
  gifts: 3,
  waiting: 1,
  ...change,
});

const deposit = (change: Partial<Deposit> = {}): Deposit => ({
  ...depositRow(),
  listed: true,
  parts: [
    { kind: 'payment', count: 4, amountMinor: 12_000 },
    { kind: 'fee', count: 4, amountMinor: -160 },
  ],
  payments: [payment(1, { status: 'recorded', match: null, gift: brief })],
  handed: [],
  stays: 'A payout stays.',
  ...change,
});

describe('money in the bank', () => {
  it('lists each amount as the statement shows it, and what is still to check', async () => {
    stubFetch({
      'GET /deposits?show=all': ok({
        ...page,
        total: 2,
        deposits: [
          depositRow(),
          depositRow({
            id: id(102),
            kind: 'paid_in',
            platform: null,
            source: null,
            reference: '',
            state: 'matched',
            waiting: 0,
            arrivedOn: '2026-12-02',
          }),
        ],
      }),
      'GET /deposits?show=failed': ok({ ...page, deposits: [] }),
    });
    open('/fundraising/bank', recorder);
    const payout = within(await screen.findByRole('row', { name: /15 December 2026/ }));
    expect(payout.getByText('Website donations')).toBeTruthy();
    expect(payout.getByText('1 payment to check')).toBeTruthy();
    expect(payout.getByRole('link').getAttribute('href')).toBe(`/fundraising/bank/${DEPOSIT}`);
    const slip = within(screen.getByRole('row', { name: /2 December 2026/ }));
    expect(slip.getByText('Gifts paid in together')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Pay gifts in together' })).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'Did not arrive');
    expect(await screen.findByText('Nothing matches.')).toBeTruthy();
  });

  it('offers a member who may only look nothing to do', async () => {
    stubFetch({ 'GET /deposits?show=all': ok({ ...page, deposits: [] }) });
    open('/fundraising/bank', session());
    expect(await screen.findByText(/^Nothing is here yet/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Pay gifts in together' })).toBeNull();
  });
});

describe('a payout', () => {
  const read = `GET /deposits/${DEPOSIT}`;

  it('says so where nothing reached the bank', async () => {
    stubFetch({ [read]: ok(deposit({ amountMinor: 0, state: 'matched', waiting: 0 })) });
    open(`/fundraising/bank/${DEPOSIT}`, recorder);
    expect(await screen.findByText('Nothing reached the bank')).toBeTruthy();
    expect(screen.getByText('Made on')).toBeTruthy();
  });

  it('shows how it adds up, and what holds it back from the accounts', async () => {
    stubFetch({
      [read]: ok(
        deposit({
          parts: [
            ...deposit().parts,
            { kind: 'refund', count: 1, amountMinor: -500 },
            { kind: 'unlisted', count: 1, amountMinor: 500 },
          ],
        }),
      ),
    });
    open(`/fundraising/bank/${DEPOSIT}`, recorder);
    expect(
      await screen.findByRole('heading', { level: 1, name: '£118.40 from Website donations' }),
    ).toBeTruthy();
    expect(screen.getByText('1 payment in it to check')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Say what they are' }).getAttribute('href')).toBe(
      `/fundraising/payments?payout=${DEPOSIT}`,
    );
    const table = within(screen.getByRole('table', { name: 'What this amount is made up of' }));
    expect(table.getByRole('row', { name: /Fees 4 .*£1\.60/ })).toBeTruthy();
    expect(table.getByRole('row', { name: /Refunds 1 .*£5/ })).toBeTruthy();
    expect(screen.getByText('In all: £118.40')).toBeTruthy();
    expect(screen.getByText(/^The service did not say what the rest was/)).toBeTruthy();
    // It is the service's own record, so there is nothing to undo.
    expect(screen.queryByRole('button', { name: 'Undo this paying-in' })).toBeNull();
  });

  it.each([
    [{ state: 'failed' }, 'This payout did not arrive'],
    [{ state: 'coming', listed: false, parts: [] }, 'What is in it is not known yet'],
  ] as const)('says so when it is %o', async (change, words) => {
    stubFetch({ [read]: ok(deposit({ ...change, parts: [], waiting: 0 })) });
    open(`/fundraising/bank/${DEPOSIT}`, recorder);
    expect(await screen.findByText(words)).toBeTruthy();
  });
});

describe('paying gifts in together', () => {
  const cheque = giftRow({ method: { key: 'cheque', label: 'Cheque' } });
  const cash = giftRow({
    id: id(12),
    donor: trust,
    amountMinor: 3_000,
    method: { key: 'cash', label: 'Cash' },
  });
  const slip = deposit({
    kind: 'paid_in',
    platform: null,
    source: null,
    amountMinor: 7_800,
    state: 'matched',
    waiting: 0,
    reference: 'Slip 41',
    payments: [],
    handed: [cheque, cash],
    stays: null,
  });
  const asked = (gifts = [cheque, cash]) => ({
    'GET /fundraising-choices': ok(choices),
    'GET /gifts-to-pay-in': ok({
      gifts,
      fromSites: [],
      more: false,
      since: '2026-06-22',
      smallSince: null,
      older: 0,
    }),
  });

  it('adds up what the statement should show, and can be undone', async () => {
    const sent = stubFetch({
      ...asked(),
      'POST /deposits': ok(slip, 201),
      [`GET /deposits/${DEPOSIT}`]: ok(slip),
      [`DELETE /deposits/${DEPOSIT}`]: { status: 204 },
      'GET /deposits?show=all': ok({ ...page, deposits: [] }),
    });
    open('/fundraising/bank/pay-in', recorder);
    const submit = await screen.findByRole('button', { name: 'Pay them in' });
    await userEvent.click(submit);
    expect(
      (await screen.findAllByText('Choose the gifts that were paid in.')).length,
    ).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('checkbox', { name: /^Choose £50/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Choose £30/ }));
    expect(screen.getByText('2 gifts, £80 in all')).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/^Taken off first/), '2');
    expect(screen.getByText('Your statement should show £78.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/^Reference/), 'Slip 41');
    await userEvent.click(submit);
    expect(
      await screen.findByRole('heading', { level: 1, name: '£78 from gifts paid in together' }),
    ).toBeTruthy();
    expect(sent.to('POST /deposits')).toEqual([
      { arrivedOn: TODAY, reference: 'Slip 41', feeMinor: 200, giftIds: [GIFT, id(12)] },
    ]);

    await userEvent.click(screen.getByRole('button', { name: 'Undo this paying-in' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Undo it' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Money in the bank' }),
    ).toBeTruthy();
    expect(sent.to(`DELETE /deposits/${DEPOSIT}`)).toHaveLength(1);
  });

  it('fills in what a giving site took, and says what cannot be paid in here', async () => {
    stubFetch({
      ...asked(),
      'GET /gifts-to-pay-in': ok({
        gifts: [cheque, cash],
        fromSites: [{ giftId: id(12), platform: 'justgiving', feeMinor: 165, giftAidMinor: 750 }],
        more: false,
        since: '2026-06-22',
        smallSince: null,
        older: 0,
      }),
    });
    open('/fundraising/bank/pay-in', recorder);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Choose £50/ }));
    const fee = screen.getByLabelText<HTMLInputElement>(/^Taken off first/);
    expect(fee.value).toBe('');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Choose £30/ }));
    expect(fee.value).toBe('1.65');
    expect(screen.getByText('Your statement should show £78.35.')).toBeTruthy();
    expect(screen.getByText('JustGiving claimed £7.50 of Gift Aid on these gifts')).toBeTruthy();
    await userEvent.clear(fee);
    await userEvent.type(fee, '3');
    expect(screen.getByText('Your statement should show £77.')).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Choose £30/ }));
    expect(fee.value).toBe('3');
    expect(screen.queryByText(/of Gift Aid on these gifts/)).toBeNull();
  });

  it('that can never be undone says why, and offers nothing', async () => {
    const stays = fundraisingRefusals.paidInSent;
    stubFetch({ [`GET /deposits/${DEPOSIT}`]: ok({ ...slip, stays }) });
    open(`/fundraising/bank/${DEPOSIT}`, recorder);
    expect(await screen.findByText(stays)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo this paying-in' })).toBeNull();
  });

  it('shows what the server refuses beside the field', async () => {
    stubFetch({
      ...asked(),
      'POST /deposits': refused('Check the form.', [
        { field: 'feeMinor', message: fundraisingMessages.paidInFee },
      ]),
    });
    open('/fundraising/bank/pay-in', recorder);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Choose £50/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Pay them in' }));
    expect((await screen.findAllByText(fundraisingMessages.paidInFee)).length).toBe(2);
  });

  it('says when nothing waits', async () => {
    stubFetch(asked([]));
    open('/fundraising/bank/pay-in', fundraiser);
    expect(await screen.findByText('No gifts are waiting to be paid in')).toBeTruthy();
  });

  it('says how many gifts from longer ago are not shown, and shows them', async () => {
    stubFetch({
      ...asked(),
      'GET /gifts-to-pay-in': ok({
        gifts: [],
        fromSites: [],
        more: false,
        since: '2026-06-22',
        smallSince: null,
        older: 2,
      }),
      'GET /gifts-to-pay-in?all=yes': ok({
        gifts: [cheque, cash],
        fromSites: [],
        more: false,
        since: '2026-06-22',
        smallSince: null,
        older: 0,
      }),
    });
    open('/fundraising/bank/pay-in', recorder);
    expect(await screen.findByText('2 older gifts have no paying-in slip either.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show them too' }));
    expect(await screen.findByRole('checkbox', { name: /^Choose £50/ })).toBeTruthy();
    expect(screen.queryByText(/older gifts/)).toBeNull();
  });

  it('is not offered to a member who may only look', async () => {
    stubFetch(asked());
    open('/fundraising/bank/pay-in', session());
    expect(await screen.findByText('You can view gifts and not change them.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pay them in' })).toBeNull();
  });
});
