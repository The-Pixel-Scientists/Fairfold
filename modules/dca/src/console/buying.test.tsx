// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { dcaMessages, dcaRefusals, type Purchase } from '../contracts/index.ts';
import {
  BRIGHT,
  CONTRACT,
  PROJECT,
  PURCHASE,
  SWIFT,
  contract,
  formReads,
  id,
  manager,
  ok,
  open,
  purchase,
  refused,
  session,
  stubFetch,
} from './harness.test.tsx';

const APPROVAL = id(25);

const waiting = (canDecide: boolean): Purchase =>
  purchase({
    state: 'waiting',
    approvals: [
      {
        id: APPROVAL,
        quoteId: id(22),
        supplier: SWIFT,
        amountMinor: 290_000,
        quotesHeld: 2,
        quotesWanted: 2,
        warnings: ['not_cheapest'],
        reason: 'They deliver.',
        status: 'requested',
        approvals: 0,
        requiredApprovals: 1,
        canDecide,
        canWithdraw: !canDecide,
        requestedBy: 'Ada Morgan',
        createdAt: '2026-06-04T09:00:00.000Z',
        settledBy: null,
        settledAt: null,
      },
    ],
  });

const at = `/activities/buying/${PURCHASE}`;
const read = `GET /purchases/${PURCHASE}`;

describe('a purchase', () => {
  it('asks why the supplier is put forward, and shows what a check found', async () => {
    const key = `POST /purchases/${PURCHASE}/approvals`;
    const sent = stubFetch({
      [read]: ok(purchase()),
      [key]: ok(waiting(false)),
    });
    open(at, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Put forward.*Swift Signs/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Another supplier quoted less.')).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Ask for approval' }));
    expect(await dialog.findAllByText(dcaMessages.approvalReason)).toHaveLength(2);
    await userEvent.type(dialog.getByLabelText('Why this supplier'), 'They deliver.');
    await userEvent.click(dialog.getByRole('button', { name: 'Ask for approval' }));
    expect(await screen.findByText('Swift Signs is put forward at £2,900')).toBeTruthy();
    expect(sent.to(key)).toEqual([{ quoteId: id(22), reason: 'They deliver.' }]);
    // Whoever asked may take it back, and never decide it.
    expect(screen.getByRole('button', { name: 'Withdraw from approval' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve supplier' })).toBeNull();
  });

  it('asks before it is withdrawn from approval', async () => {
    const key = `POST /purchases/${PURCHASE}/approvals/${APPROVAL}/withdraw`;
    const sent = stubFetch({ [read]: ok(waiting(false)), [key]: ok(purchase()) });
    open(at, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw from approval' }));
    const question = screen.getByRole('dialog', { name: 'Withdraw this purchase from approval?' });
    expect(within(question).getByText(/put a supplier forward again\.$/)).toBeTruthy();
    await userEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.to(key)).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Withdraw from approval' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Withdraw from approval' }),
    );
    expect(
      await screen.findByText('Withdrawn. You can put a supplier forward again.'),
    ).toBeTruthy();
    expect(sent.to(key)).toHaveLength(1);
  });

  it('is decided by an approver, who reads the reason first', async () => {
    const key = `POST /purchases/${PURCHASE}/approvals/${APPROVAL}/approve`;
    const approved = purchase({ state: 'approved', supplier: SWIFT, amountMinor: 290_000 });
    const sent = stubFetch({ [read]: ok(waiting(true)), [key]: ok(approved) });
    open(at, session('dca.purchases.approve'));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve supplier' }));
    expect(sent.to(key)).toEqual([]);
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Approve supplier' }));
    expect(
      await screen.findByText('Supplier approved. The contract can be recorded now.'),
    ).toBeTruthy();
    expect(sent.to(key)).toHaveLength(1);
  });

  it('says so when someone decided it first', async () => {
    stubFetch({
      [read]: ok(waiting(true)),
      [`POST /purchases/${PURCHASE}/approvals/${APPROVAL}/approve`]: refused(
        dcaRefusals.approvalSettled,
      ),
    });
    open(at, session('dca.purchases.approve'));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve supplier' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve supplier' }),
    );
    expect(await screen.findByText(dcaRefusals.approvalSettled)).toBeTruthy();
  });
});

describe('recording a contract', () => {
  const enterFirstDay = async () => {
    const first = within(screen.getByRole('group', { name: 'First day' }));
    await userEvent.type(first.getByLabelText('Day'), '10');
    await userEvent.type(first.getByLabelText('Month'), '6');
    await userEvent.type(first.getByLabelText('Year'), '2026');
  };

  it('fills itself in from the purchase that was approved', async () => {
    const approved = purchase({ state: 'approved', supplier: BRIGHT, amountMinor: 250_000 });
    const key = 'POST /supplier-contracts';
    const sent = stubFetch({
      ...formReads,
      [read]: ok(approved),
      [key]: ok(contract(), 201),
      [`GET /supplier-contracts/${CONTRACT}`]: ok(contract()),
    });
    open(`/activities/contracts/new?purchase=${PURCHASE}`, manager);
    expect(await screen.findByText('Bright Print was approved at £2,500')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Reference'), 'C-003');
    await enterFirstDay();
    await userEvent.click(screen.getByRole('button', { name: 'Record contract' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Printing the guides' }),
    ).toBeTruthy();
    expect(sent.to(key)).toMatchObject([
      {
        projectId: PROJECT,
        purchaseId: PURCHASE,
        supplierId: BRIGHT.id,
        categoryKey: 'services',
        valueMinor: 250_000,
        startsOn: '2026-06-10',
        endsOn: null,
        reason: '',
      },
    ]);
  });

  it('asks why it goes ahead when a check finds something', async () => {
    const answers = [
      refused('Check what you entered.', [{ field: 'reason', message: dcaMessages.warnReason }]),
    ];
    stubFetch({
      ...formReads,
      [read]: ok(purchase({ state: 'approved', supplier: BRIGHT, amountMinor: 250_000 })),
      'POST /supplier-contracts': () => answers.shift() ?? refused('Once too often.'),
    });
    open(`/activities/contracts/new?purchase=${PURCHASE}`, manager);
    await userEvent.type(await screen.findByLabelText('Reference'), 'C-003');
    await userEvent.click(screen.getByRole('button', { name: 'Record contract' }));
    expect(await screen.findAllByText(dcaMessages.contractStart)).toHaveLength(2);
    await enterFirstDay();
    await userEvent.click(screen.getByRole('button', { name: 'Record contract' }));
    expect(await screen.findByLabelText('Why you are going ahead')).toBeTruthy();
  });
});

describe('a contract', () => {
  const page = `/activities/contracts/${CONTRACT}`;
  const own = `GET /supplier-contracts/${CONTRACT}`;

  it('asks Payments for a payment, and leaves the paying to them', async () => {
    const key = `POST /supplier-contracts/${CONTRACT}/payments/${id(32)}/ask`;
    const [paid, planned] = contract().payments;
    const asked = contract({
      payments: [paid, planned].flatMap((payment) =>
        payment === undefined
          ? []
          : [payment.id === id(32) ? { ...payment, state: 'waiting' as const } : payment],
      ),
    });
    const sent = stubFetch({ [own]: ok(contract()), [key]: ok(asked) });
    open(page, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Ask Payments/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/£1,500 due on 1 December 2026, to Bright Print\./)).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Ask Payments' }));
    expect(await screen.findByText('Sent to Payments')).toBeTruthy();
    expect(sent.to(key)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Record as paid/ })).toBeNull();
  });

  it('is recorded as paid here where Payments is off', async () => {
    stubFetch({ [own]: ok(contract({ viaPayments: false })) });
    open(page, manager);
    expect(await screen.findByRole('button', { name: /^Record as paid/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Ask Payments/ })).toBeNull();
  });

  it('keeps what it went ahead in spite of in view', async () => {
    stubFetch({
      [own]: ok(contract({ warnings: ['over_budget'], reason: 'The board agreed the overspend.' })),
    });
    open(page, session());
    expect(await screen.findByText('It went ahead in spite of a warning')).toBeTruthy();
    expect(screen.getByText('It takes the project over its budget.')).toBeTruthy();
    expect(screen.getByText(/The board agreed the overspend\./)).toBeTruthy();
  });
});
