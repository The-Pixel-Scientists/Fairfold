// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  entryIdOf,
  guessPaymentColumns,
  paymentFileKind,
  paymentFileSchema,
  readSignedAmount,
  type PaymentFileRow,
} from './index.ts';

describe('an amount in a giving site’s file', () => {
  it('can be below zero, however the site writes that', () => {
    expect(readSignedAmount('£1,250.50', 2)).toBe(125_050);
    for (const written of ['-5.00', '−5.00', '£-5.00', '-£5.00', '5.00-', '(5.00)']) {
      expect(readSignedAmount(written, 2), written).toBe(-500);
    }
    expect(Object.is(readSignedAmount('-0.00', 2), 0)).toBe(true);
    expect(readSignedAmount('five', 2)).toBeNull();
  });
});

describe('the columns of a giving site’s file', () => {
  it('are guessed from their headings', () => {
    expect(
      guessPaymentColumns([
        'Donation Date',
        'Donation Reference',
        'Donor First Name',
        'Donation Amount',
        'Payment Reference',
        'Payment Date',
      ]),
    ).toEqual({ takenOn: 0, reference: 1, firstName: 2, amount: 3, payout: 4, payoutOn: 5 });
  });
});

describe('what a row of the file is', () => {
  const kind = (platform: 'justgiving' | 'paypal', type: string, amountMinor = 500, status = '') =>
    paymentFileKind(platform, { type, status, amountMinor });

  it('is a payment unless it says it went back, or was never taken', () => {
    expect(kind('justgiving', 'Donation')).toBe('payment');
    expect(kind('justgiving', 'Refund')).toBe('refund');
    expect(kind('justgiving', '', -500)).toBe('refund');
    expect(kind('justgiving', 'Gift Aid')).toBe('gift_aid');
    expect(kind('justgiving', 'Donation', 500, 'Cancelled')).toBeNull();
  });

  it('is nothing to do with a donor where PayPal is moving its own balance', () => {
    expect(kind('paypal', 'Donation Payment')).toBe('payment');
    expect(kind('paypal', 'Payment Refund', -500)).toBe('refund');
    expect(kind('paypal', 'General Withdrawal', -500)).toBeNull();
    expect(kind('paypal', 'General Currency Conversion')).toBeNull();
    // The payment itself, later given back. The refund has a row of its own.
    expect(kind('paypal', 'Donation Payment', 500, 'Refunded')).toBe('payment');
  });
});

describe('the rows sent', () => {
  const row: PaymentFileRow = {
    kind: 'payment',
    reference: 'D-1',
    about: null,
    takenOn: '2026-12-01',
    amountMinor: 1000,
    feeMinor: 20,
    giftAidMinor: 250,
    payerName: 'Ada Morgan',
    payerEmail: 'ada@example.org',
    detail: '',
    payout: null,
  };
  const file = (rows: readonly PaymentFileRow[], platform = 'justgiving') =>
    paymentFileSchema.safeParse({
      fileName: 'december.csv',
      platform,
      currency: 'GBP',
      methodKey: 'platform',
      campaignId: null,
      fundId: null,
      claimsGiftAid: true,
      receipts: false,
      rows,
    });

  it('can hold a gift and its refund under one reference, but no row twice', () => {
    expect(file([row, { ...row, kind: 'refund', giftAidMinor: 0 }]).success).toBe(true);
    expect(file([row, row]).success).toBe(false);
    expect(file([row, { ...row, kind: 'refund', giftAidMinor: 0 }], 'paypal').success).toBe(false);
  });

  it('keep each under an id of its own', () => {
    expect(entryIdOf('justgiving', 'payment', row)).toBe('D-1');
    expect(entryIdOf('justgiving', 'gift_aid', row)).toBe('D-1/gift-aid');
    expect(entryIdOf('paypal', 'refund', row)).toBe('D-1');
  });
});
