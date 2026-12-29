// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { expectedOn, figureInputSchema, leftOf, type Income } from './left.ts';
import type { FundFlow } from './position.ts';

const flow = (on: string | null, amountMinor: number, state: FundFlow['state']) => ({
  on,
  amountMinor,
  state,
});
const income = (on: string, amountMinor: number, state: Income['state'] = 'received'): Income => ({
  kind: 'gift',
  on,
  amountMinor,
  state,
  count: 1,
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
