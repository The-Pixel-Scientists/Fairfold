// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { expectedOn, figureInputSchema, leftOf, receivedIn, type Income } from './left.ts';
import type { FundFlow } from './position.ts';

const flow = (on: string | null, amountMinor: number, state: FundFlow['state']) => ({
  on,
  amountMinor,
  state,
});
/** Received on `on`. It reached the bank that day too, unless `bankedOn` says otherwise. */
const income = (
  on: string,
  amountMinor: number,
  state: Income['state'] = 'received',
  bankedOn: string | null = on,
): Income => ({
  kind: 'gift',
  on,
  bankedOn,
  giftBankedOn: bankedOn,
  amountMinor,
  state,
  count: 1,
});
/** A fee that left the bank on `on`, or came back to it where it was returned. */
const fee = (on: string, amountMinor: number, state: Income['state'] = 'received'): Income => ({
  ...income(on, amountMinor, state),
  kind: 'fee',
});
const figure = (asAt: string, amountMinor: number, promisedMinor = 0) => ({
  asAt,
  amountMinor,
  promisedMinor,
  capitalMinor: null,
  leftOut: [],
});

describe('what is left in a fund', () => {
  it('starts from the accounts, and counts only the money that moved after that day', () => {
    const flows = [
      flow('2027-03-31', 900, 'spent'),
      flow('2027-04-01', 200, 'spent'),
      flow('2027-05-01', 50, 'returned'),
      flow('2027-06-01', 300, 'promised'),
      flow(null, 100, 'promised'),
    ];
    const incomes = [
      income('2027-03-31', 5000),
      income('2027-04-01', 400),
      income('2027-04-09', 100, 'given_back'),
    ];
    expect(leftOf(figure('2027-03-31', 1000), flows, incomes)).toEqual({
      asAt: '2027-03-31',
      startMinor: 1000,
      receivedMinor: 300,
      investedMinor: 0,
      chargedMinor: 0,
      chargesInMinor: 0,
      spentMinor: 150,
      leftMinor: 1150,
      keepsCapital: false,
      capitalMinor: null,
      promisedMinor: 400,
      afterMinor: 750,
    });
  });

  it('counts what came in from the day it reached the bank, and not the day it was received', () => {
    const start = figure('2027-03-31', 1000);
    const since = (...incomes: Income[]) => leftOf(start, [], incomes)?.receivedMinor;
    // Received before the balance and paid out after it: the accounts had not got it yet.
    expect(since(income('2027-03-30', 500, 'received', '2027-04-02'))).toBe(500);
    // The bank had it before the balance, so the balance has it, whatever day the gift carries.
    expect(since(income('2027-04-01', 500, 'received', '2027-03-30'))).toBe(0);
    // At the bank on the day of the balance, which the balance takes in.
    expect(since(income('2027-03-29', 500, 'received', '2027-03-31'))).toBe(0);
    expect(since(income('2027-03-29', 500, 'received', '2027-04-01'))).toBe(500);
    // Not yet at the bank, so no balance has it, whenever it was received.
    expect(since(income('2027-03-01', 500, 'received', null))).toBe(500);
    expect(since(income('2027-04-20', 500, 'received', null))).toBe(500);
  });

  it('takes off what went back from the day it left the bank', () => {
    const start = figure('2027-03-31', 1000);
    const since = (bankedOn: string | null) =>
      leftOf(start, [], [income('2027-03-30', 200, 'given_back', bankedOn)])?.receivedMinor;
    expect(since('2027-03-30')).toBe(0);
    expect(since('2027-03-31')).toBe(0);
    expect(since('2027-04-01')).toBe(-200);
    expect(since(null)).toBe(-200);
  });

  it('takes payment fees off what came in since, from the day they left the bank', () => {
    const start = figure('2027-03-31', 5_000_000);
    const gifts = income('2027-04-10', 1_000_000);
    const left = (...fees: Income[]) => leftOf(start, [], [gifts, ...fees]);
    // 50,000.00 in the fund, 10,000.00 of gifts since and 170.00 of fees: 59,830.00.
    expect(left(fee('2027-04-12', 17_000))).toMatchObject({
      receivedMinor: 983_000,
      leftMinor: 5_983_000,
    });
    // The balance already has a fee that left the bank on its day or before.
    expect(left(fee('2027-03-31', 17_000))?.receivedMinor).toBe(1_000_000);
    expect(left(fee('2027-03-20', 17_000))?.receivedMinor).toBe(1_000_000);
    // A fee the service returned is added back.
    expect(
      left(fee('2027-04-12', 17_000), fee('2027-04-20', 2_000, 'given_back'))?.receivedMinor,
    ).toBe(985_000);
    expect(left(fee('2027-03-20', 2_000, 'given_back'))?.receivedMinor).toBe(1_000_000);
  });

  it('never counts a fee as money that came in', () => {
    const rows = [income('2027-04-10', 1000), fee('2027-04-12', 30)];
    expect(receivedIn(rows)).toBe(1000);
    expect(receivedIn([fee('2027-04-12', 30), fee('2027-04-13', 10, 'given_back')])).toBe(0);
  });

  it('is not worked out with nothing to start from', () => {
    expect(leftOf(null, [flow('2027-04-01', 200, 'spent')], [])).toBeNull();
  });

  it('takes a grant off once where the accounts had already counted it as spent', () => {
    // 1,000 in the fund and a 300 grant awarded but unpaid, so the accounts say 700.
    const accrued = figure('2027-03-31', 700, 300);
    const before = leftOf(accrued, [flow('2027-06-01', 300, 'promised')], []);
    expect([before?.leftMinor, before?.afterMinor]).toEqual([1000, 700]);
    const paid = leftOf(accrued, [flow('2027-06-01', 300, 'spent')], []);
    expect([paid?.leftMinor, paid?.afterMinor]).toEqual([700, 700]);
  });

  it('counts a payment still not made after the day it was due', () => {
    const late = leftOf(figure('2027-03-31', 500), [flow('2027-02-01', 200, 'promised')], []);
    expect([late?.leftMinor, late?.afterMinor]).toEqual([500, 300]);
  });
});

describe('comparing the accounts with what Fairfold worked out', () => {
  it('counts from the day after one balance to the day of the next', () => {
    const flows = [flow('2027-04-30', 200, 'spent'), flow('2027-05-01', 999, 'spent')];
    const incomes = [income('2027-03-31', 999), income('2027-04-30', 50)];
    expect(expectedOn('2027-04-30', figure('2027-03-31', 900, 100), flows, incomes)).toEqual({
      totalMinor: 850,
      capitalMinor: null,
    });
  });
});

describe('comparing by the day the money reached the bank', () => {
  const before = figure('2027-03-31', 1000);
  const expected = (bankedOn: string | null, state: Income['state'] = 'received') =>
    expectedOn('2027-04-30', before, [], [income('2027-04-10', 300, state, bankedOn)]).totalMinor;

  it('leaves out what the earlier balance had, on its day or before', () => {
    expect(expected('2027-03-30')).toBe(1000);
    expect(expected('2027-03-31')).toBe(1000);
  });

  it('counts what reached the bank after the earlier balance, up to the day of the later one', () => {
    expect(expected('2027-04-01')).toBe(1300);
    expect(expected('2027-04-30')).toBe(1300);
    expect(expected('2027-04-30', 'given_back')).toBe(700);
  });

  it('leaves out what reached the bank after the later balance, or has not yet', () => {
    expect(expected('2027-05-01')).toBe(1000);
    expect(expected(null)).toBe(1000);
    expect(expected(null, 'given_back')).toBe(1000);
  });

  it('takes off the fees that left the bank between the two balances', () => {
    const fees = [
      fee('2027-03-31', 11),
      fee('2027-04-01', 20),
      fee('2027-04-30', 30),
      fee('2027-04-15', 5, 'given_back'),
      fee('2027-05-01', 700),
    ];
    expect(expectedOn('2027-04-30', before, [], fees).totalMinor).toBe(1000 - 20 - 30 + 5);
  });

  it('goes by the bank day at both ends, whenever the gift was received', () => {
    // Received in March and paid out in April: the March balance did not have it, the April one does.
    const paidOutLater = income('2027-03-30', 500, 'received', '2027-04-02');
    expect(expectedOn('2027-04-30', before, [], [paidOutLater]).totalMinor).toBe(1500);
    // Received in April and paid out in May: the April balance does not have it yet.
    const stillToCome = income('2027-04-29', 500, 'received', '2027-05-03');
    expect(expectedOn('2027-04-30', before, [], [stillToCome]).totalMinor).toBe(1000);
  });
});

describe('a balance someone copies', () => {
  const input = {
    asAt: '2027-03-31',
    amountMinor: 0,
    overdrawn: false,
    promisedMinor: 0,
    capitalMinor: null,
    leftOut: [],
    note: '',
  };

  it('may be nothing, and is overspent only by an amount', () => {
    expect(figureInputSchema.safeParse(input).success).toBe(true);
    expect(figureInputSchema.safeParse({ ...input, overdrawn: true }).success).toBe(false);
    expect(figureInputSchema.safeParse({ ...input, amountMinor: -1 }).success).toBe(false);
  });
});
