// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { PaymentFileRow, PaymentRow } from '../../contracts/index.ts';
import { partsOf } from './deposits.ts';
import { entriesOf, payoutsOf } from './files.ts';

const row = (change: Partial<PaymentFileRow> = {}): PaymentFileRow => ({
  kind: 'payment',
  reference: 'D-1',
  about: null,
  takenOn: '2026-12-01',
  amountMinor: 1000,
  feeMinor: 20,
  giftAidMinor: 0,
  giftAidLeft: false,
  payerName: 'Ada Morgan',
  payerEmail: 'ada@example.org',
  detail: 'Ada’s run',
  payout: { reference: 'P-1', on: '2026-12-05' },
  ...change,
});

describe('a row of a giving site’s file', () => {
  it('is two entries where Gift Aid came with the gift, and only the gift says who gave', () => {
    expect(entriesOf('justgiving', row({ giftAidMinor: 250 }))).toMatchObject([
      { id: 'D-1', kind: 'payment', amountMinor: 1000, feeMinor: 20, payerName: 'Ada Morgan' },
      { id: 'D-1/gift-aid', kind: 'gift_aid', amountMinor: 250, feeMinor: 0, payerName: '' },
    ]);
  });

  it('is money out where it is a refund, about the payment it names', () => {
    expect(entriesOf('justgiving', row({ kind: 'refund', feeMinor: -20 }))).toMatchObject([
      {
        id: 'D-1/refund/20261201/1000/P-1',
        about: 'D-1',
        amountMinor: -1000,
        feeMinor: -20,
        payerEmail: '',
      },
    ]);
    expect(entriesOf('enthuse', row({ kind: 'other_out', amountMinor: 500 }))).toMatchObject([
      { kind: 'other', amountMinor: -500 },
    ]);
    expect(entriesOf('paypal', row({ kind: 'refund', about: 'D-0' }))[0]?.about).toBe('D-0');
  });
});

describe('the payouts a file names', () => {
  it('come to what their rows do after fees, on the last day named', () => {
    const rows = [
      row({ giftAidMinor: 250 }),
      row({ reference: 'D-2', payout: { reference: 'P-1', on: '2026-12-06' } }),
      row({ reference: 'D-0', kind: 'refund', feeMinor: 0, amountMinor: 300 }),
      row({ reference: 'D-3', payout: null }),
    ];
    expect(payoutsOf(rows.flatMap((each) => entriesOf('justgiving', each)))).toEqual([
      { id: 'P-1', arrivedOn: '2026-12-06', amountMinor: 1000 - 20 + 250 + 1000 - 20 - 300 },
    ]);
  });
});

describe('how a payout adds up', () => {
  const payment = (change: Partial<PaymentRow>) =>
    ({
      kind: 'payment',
      status: 'recorded',
      amountMinor: 1000,
      feeMinor: 0,
      ...change,
    }) as PaymentRow;

  it('says what the service did not list, so that it always does', () => {
    const parts = partsOf(1800, [
      payment({ feeMinor: 20 }),
      payment({ status: 'left_out', feeMinor: 20 }),
      payment({ kind: 'refund', amountMinor: -200 }),
    ]);
    expect(parts).toEqual([
      { kind: 'payment', count: 1, amountMinor: 1000 },
      { kind: 'refund', count: 1, amountMinor: -200 },
      { kind: 'left_out', count: 1, amountMinor: 1000 },
      { kind: 'fee', count: 2, amountMinor: -40 },
      { kind: 'unlisted', count: 1, amountMinor: 40 },
    ]);
  });

  it('lists its parts in one order, whatever order the payments came in', () => {
    const payments = [
      payment({ kind: 'refund', amountMinor: -200 }),
      payment({ status: 'left_out', feeMinor: 20 }),
      payment({ feeMinor: 20 }),
    ];
    expect(partsOf(1760, payments)).toEqual(partsOf(1760, payments.toReversed()));
  });
});
