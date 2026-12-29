// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  entryIdOf,
  guessPaymentColumns,
  isGiftAidReport,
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

  it('is not read where a comma stands before the pence', () => {
    for (const written of ['12,50', '€12,5', '1.250,00', '1.200,50', '-12,50']) {
      expect(readSignedAmount(written, 2), written).toBeNull();
    }
    expect(readSignedAmount('12,500', 2)).toBe(1_250_000);
    expect(readSignedAmount('1,250,000.10 GBP', 2)).toBe(125_000_010);
  });
});

describe('the columns of a giving site’s file', () => {
  it('are guessed from their headings', () => {
    expect(
      guessPaymentColumns(
        [
          'Donation Date',
          'Donation Reference',
          'Donor First Name',
          'Donation Amount',
          'Payment Reference',
          'Payment Date',
        ],
        'justgiving',
      ),
    ).toEqual({ takenOn: 0, reference: 1, firstName: 2, amount: 3, payout: 4, payoutOn: 5 });
  });

  const named = (platform: 'justgiving' | 'enthuse', row: readonly string[]) =>
    Object.fromEntries(
      Object.entries(guessPaymentColumns(row, platform)).map(([field, at]) => [field, row[at]]),
    );

  it('are JustGiving’s own in its payment report', () => {
    const report = [
      'Donation Ref',
      'Donation Date',
      'Donation Amount',
      'Net Donation Amount',
      'Net Donation Amount Paid',
      'Payment Type',
      'Donor FirstName',
      'Donor LastName',
      'Donor E-mail',
      'Donation Payment Reference',
      'Donation Payment Reference Date',
    ];
    expect(isGiftAidReport('justgiving', report)).toBe(false);
    expect(named('justgiving', report)).toEqual({
      reference: 'Donation Ref',
      takenOn: 'Donation Date',
      amount: 'Donation Amount',
      net: 'Net Donation Amount Paid',
      firstName: 'Donor FirstName',
      lastName: 'Donor LastName',
      email: 'Donor E-mail',
      payout: 'Donation Payment Reference',
      payoutOn: 'Donation Payment Reference Date',
    });
  });

  it('are the Gift Aid’s, and not the donation’s, in JustGiving’s Gift Aid report', () => {
    const report = [
      'Donation Ref',
      'Donation Date',
      'Donation Amount',
      'Donation Payment Reference',
      'Gross Gift Aid Payable',
      'Net Gift Aid Amount Paid',
      'Gift Aid Payment Reference',
      'Gift Aid Payment Reference Date',
    ];
    expect(isGiftAidReport('justgiving', report)).toBe(true);
    expect(named('justgiving', report)).toEqual({
      reference: 'Donation Ref',
      takenOn: 'Donation Date',
      amount: 'Gross Gift Aid Payable',
      net: 'Net Gift Aid Amount Paid',
      payout: 'Gift Aid Payment Reference',
      payoutOn: 'Gift Aid Payment Reference Date',
    });
  });

  it('leave out Gift Aid that JustGiving’s donation report says is still to come', () => {
    expect(
      named('justgiving', [
        'Donation Ref',
        'Donation Auth Amount',
        'Donation Auth Currency Code',
        'Transaction Status',
        'Gift Aid Amount',
      ]),
    ).toEqual({
      reference: 'Donation Ref',
      amount: 'Donation Auth Amount',
      currency: 'Donation Auth Currency Code',
      status: 'Transaction Status',
    });
  });

  it('are Enthuse’s own, where Payment Date is the day the donor paid', () => {
    expect(
      named('enthuse', [
        'Payment ID',
        'Payment Date',
        'Payment Type',
        'Payment Transaction Type',
        'Payment Category',
        'Payment Currency',
        'Payment Amount',
        'Payout Net Amount',
        'Gift Aid Amount',
        'Gift Aid Status',
        'Supporter First Name',
        'Supporter Last Name',
        'Supporter Email',
        'Payout ID',
        'Payout Paid On',
      ]),
    ).toEqual({
      reference: 'Payment ID',
      takenOn: 'Payment Date',
      type: 'Payment Transaction Type',
      category: 'Payment Category',
      currency: 'Payment Currency',
      amount: 'Payment Amount',
      net: 'Payout Net Amount',
      giftAid: 'Gift Aid Amount',
      giftAidStatus: 'Gift Aid Status',
      firstName: 'Supporter First Name',
      lastName: 'Supporter Last Name',
      email: 'Supporter Email',
      payout: 'Payout ID',
      payoutOn: 'Payout Paid On',
    });
    expect(named('enthuse', ['Transaction Reference', 'Net Payment Amount'])).toEqual({
      reference: 'Transaction Reference',
      net: 'Net Payment Amount',
    });
  });
});

describe('what a row of the file is', () => {
  const kind = (
    platform: 'justgiving' | 'enthuse' | 'paypal',
    type: string,
    amountMinor = 500,
    status = '',
  ) => paymentFileKind(platform, { type, status, amountMinor });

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

  it('is money taken back or won back where PayPal settles a dispute, and never its fee', () => {
    expect(kind('paypal', 'Chargeback', -2500)).toBe('dispute');
    expect(kind('paypal', 'Chargeback Reversal', 2500)).toBe('dispute_won');
    expect(kind('paypal', 'Payment Reversal', -2500)).toBe('refund');
    expect(kind('paypal', 'Chargeback Fee', -1400)).toBeNull();
    expect(kind('paypal', 'Reversal of General Account Hold', 500)).toBeNull();
    expect(kind('paypal', 'Payment Refund', 500)).toBeNull();
  });

  it('is what Enthuse says of it, and no gift where something was sold', () => {
    expect(kind('enthuse', 'Payment')).toBe('payment');
    expect(kind('enthuse', 'Refund')).toBe('refund');
    expect(kind('enthuse', 'Dispute', -500)).toBe('dispute');
    expect(kind('enthuse', 'Failed Refund')).toBe('dispute_won');
    expect(kind('enthuse', 'Unpaid')).toBeNull();
    const ticket = { status: '', category: 'Event ticket', amountMinor: 500 };
    expect(paymentFileKind('enthuse', { ...ticket, type: 'Payment' })).toBe('other_in');
    expect(paymentFileKind('enthuse', { ...ticket, type: 'Refund' })).toBe('other_out');
  });
});

describe('which way the money of a row went', () => {
  const kind = (type: string, amountMinor: number, more: object = {}) =>
    paymentFileKind('enthuse', { type, status: '', amountMinor, ...more });

  it('is what its sign says, in a file that writes money going out below zero', () => {
    const signed = { signed: true };
    expect(kind('Dispute', -4000, signed)).toBe('dispute');
    expect(kind('Dispute', 4000, signed)).toBe('dispute_won');
    expect(kind('Refund', 4000, signed)).toBe('dispute_won');
    // Its amount can be written as a size while what it did to the payout has the sign.
    expect(kind('Dispute', 4000, { signed: true, below: true })).toBe('dispute');
    expect(kind('Refund', 4000, { signed: true, below: true })).toBe('refund');
    // The donation keeps its own row once it was refunded in another.
    expect(kind('Payment', 4000, { signed: true, status: 'Refunded' })).toBe('payment');
  });

  it('is not guessed for a dispute where the file has no signs', () => {
    expect(kind('Dispute', 4000)).toBe('unclear');
    expect(kind('Refund', 4000)).toBe('refund');
    expect(kind('Payment', 4000, { status: 'Refunded' })).toBe('refund');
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
    giftAidLeft: false,
    payerName: 'Ada Morgan',
    payerEmail: 'ada@example.org',
    detail: '',
    payout: null,
  };
  const file = (rows: readonly PaymentFileRow[], platform = 'justgiving', claimsGiftAid = true) =>
    paymentFileSchema.safeParse({
      fileName: 'december.csv',
      platform,
      currency: 'GBP',
      methodKey: 'platform',
      campaignId: null,
      fundId: null,
      claimsGiftAid,
      receipts: false,
      rows,
    });

  it('can hold a gift and its refund under one reference, but no row twice', () => {
    expect(file([row, { ...row, kind: 'refund', giftAidMinor: 0 }]).success).toBe(true);
    expect(file([row, row]).success).toBe(false);
    expect(file([row, { ...row, kind: 'refund', giftAidMinor: 0 }], 'paypal').success).toBe(false);
  });

  it('hold no Gift Aid the site paid where nobody says the site claims it', () => {
    expect(file([row], 'justgiving', false).success).toBe(false);
    expect(file([{ ...row, giftAidMinor: 0 }], 'justgiving', false).success).toBe(true);
    const aid = { ...row, kind: 'gift_aid', giftAidMinor: 0 } as const;
    expect(file([aid], 'justgiving', false).success).toBe(false);
    expect(file([aid]).success).toBe(true);
  });

  it('hold no Gift Aid beside a donation the site has not claimed on', () => {
    expect(file([{ ...row, giftAidLeft: true }]).success).toBe(false);
    expect(file([{ ...row, giftAidLeft: true, giftAidMinor: 0 }]).success).toBe(true);
    const back = { ...row, kind: 'refund', giftAidLeft: true, giftAidMinor: 0 } as const;
    expect(file([back]).success).toBe(false);
  });

  it('can give one donation back in two parts', () => {
    const part = { ...row, kind: 'refund', giftAidMinor: 0, amountMinor: 300 } as const;
    expect(file([row, part, { ...part, amountMinor: 200 }]).success).toBe(true);
    expect(file([row, part, part]).success).toBe(false);
    expect(entryIdOf('justgiving', 'refund', part)).toBe('D-1/refund/20261201/300');
  });

  it('keep each under an id of its own', () => {
    expect(entryIdOf('justgiving', 'payment', row)).toBe('D-1');
    expect(entryIdOf('justgiving', 'gift_aid', row)).toBe('D-1/gift-aid');
    expect(entryIdOf('paypal', 'refund', row)).toBe('D-1');
  });
});
