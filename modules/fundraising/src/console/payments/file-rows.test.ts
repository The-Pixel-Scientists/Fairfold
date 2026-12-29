// SPDX-License-Identifier: AGPL-3.0-or-later

import { readCsvRows } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { guessPaymentColumns } from '../../contracts/index.ts';
import type { FilePlatform } from '../../contracts/index.ts';
import { payoutsIn, readPaymentRows } from './file-rows.ts';

const read = (csv: string, platform: FilePlatform = 'justgiving', claimsGiftAid = true) => {
  const rows = readCsvRows(csv);
  return readPaymentRows(rows, guessPaymentColumns(rows[0]?.cells ?? []), {
    platform,
    claimsGiftAid,
    headings: true,
    currency: 'GBP',
    digits: 2,
    today: '2026-12-22',
  });
};

describe('a JustGiving payment report', () => {
  const report = [
    'Donation Reference,Donation Date,Donor First Name,Donor Last Name,Donor Email,Donation Amount,Gift Aid Amount,Net Amount,Payment Reference,Payment Date',
    'D1,01/12/2026,Ada,Morgan,ada@example.org,£20.00,£5.00,£24.40,P7,08/12/2026',
    'D2,02/12/2026,,,,£10.00,,£9.70,P7,08/12/2026',
    'D3,20/12/2026,Bo,Ali,,£5.00,,£4.80,P8,29/12/2026',
  ].join('\n');

  it('works the fee out from what reached the bank', () => {
    const { rows, unread } = read(report);
    expect(unread).toEqual([]);
    expect(rows).toMatchObject([
      {
        reference: 'D1',
        takenOn: '2026-12-01',
        amountMinor: 2000,
        giftAidMinor: 500,
        feeMinor: 60,
        payerName: 'Ada Morgan',
        payout: { reference: 'P7', on: '2026-12-08' },
      },
      { reference: 'D2', amountMinor: 1000, feeMinor: 30, payerName: '' },
      // Its payout has not arrived yet.
      { reference: 'D3', payout: null },
    ]);
  });

  it('says what each payout should have come to', () => {
    expect(payoutsIn(read(report).rows)).toEqual([
      { reference: 'P7', on: '2026-12-08', payments: 2, amountMinor: 3410 },
    ]);
  });

  it('takes no Gift Aid from it where the charity claims its own', () => {
    const own = read(
      'Donation Reference,Donation Date,Donation Amount,Gift Aid Amount,Fee\nD1,01/12/2026,20.00,5.00,0.60',
      'justgiving',
      false,
    );
    expect(own.rows).toMatchObject([{ giftAidMinor: 0, feeMinor: 60 }]);
  });
});

describe('PayPal’s own file', () => {
  it('keeps donations and refunds, and passes over the rest', () => {
    const { rows, unread, passed } = read(
      [
        'Date,Name,Type,Status,Currency,Gross,Fee,Net,From Email Address,Transaction ID,Reference Txn ID',
        '01/12/2026,Ada Morgan,Donation Payment,Completed,GBP,25.00,-0.65,24.35,ada@example.org,T1,',
        '03/12/2026,Ada Morgan,Payment Refund,Completed,GBP,-25.00,0.65,-24.35,,T2,T1',
        '04/12/2026,,General Withdrawal,Completed,GBP,-10.00,0.00,-10.00,,T3,',
      ].join('\n'),
      'paypal',
      false,
    );
    expect(unread).toEqual([]);
    expect(passed).toBe(1);
    expect(rows).toMatchObject([
      { kind: 'payment', reference: 'T1', amountMinor: 2500, feeMinor: 65 },
      { kind: 'refund', reference: 'T2', about: 'T1', amountMinor: 2500, feeMinor: -65 },
    ]);
  });
});

describe('a row that cannot be read', () => {
  it('is left out with its line and why, and the others go in', () => {
    const { rows, unread } = read(
      [
        'Donation Reference,Donation Date,Donation Amount,Currency',
        'D1,01/12/2026,20.00,GBP',
        'D1,01/12/2026,20.00,GBP',
        'D2,sometime,20.00,GBP',
        ',01/12/2026,20.00,GBP',
        'D3,01/12/2026,20.00,EUR',
        'D4,01/01/2027,20.00,GBP',
      ].join('\n'),
    );
    expect(rows.map(({ reference }) => reference)).toEqual(['D1']);
    expect(unread.map(({ line }) => line)).toEqual([3, 4, 5, 6, 7]);
  });
});
