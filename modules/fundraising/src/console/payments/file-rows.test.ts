// SPDX-License-Identifier: AGPL-3.0-or-later

import { readCsvRows } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { guessPaymentColumns, isGiftAidReport } from '../../contracts/index.ts';
import type { FilePlatform } from '../../contracts/index.ts';
import { payoutsIn, reached, readPaymentRows, rowsToTake } from './file-rows.ts';

const read = (csv: string, platform: FilePlatform = 'justgiving', claimsGiftAid = true) => {
  const rows = readCsvRows(csv);
  const first = rows[0]?.cells ?? [];
  return readPaymentRows(rows, guessPaymentColumns(first, platform), {
    giftAidReport: isGiftAidReport(platform, first),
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

describe('JustGiving’s own columns', () => {
  it('give the payout, and none where it still awaits payment', () => {
    const { rows, unread } = read(
      [
        'Donation Ref,Donation Date,Donation Amount,Net Donation Amount,Net Donation Amount Paid,Payment Type,Donor E-mail,Donation Payment Reference,Donation Payment Reference Date',
        '1001,01/12/2026,20.00,19.40,19.70,Visa,ada@example.org,JG55,08/12/2026',
        '1002,02/12/2026,10.00,9.70,9.70,Visa,,Awaiting payment,',
      ].join('\n'),
    );
    expect(unread).toEqual([]);
    expect(rows).toMatchObject([
      {
        reference: '1001',
        feeMinor: 30,
        payerEmail: 'ada@example.org',
        payout: { reference: 'JG55', on: '2026-12-08' },
      },
      { reference: '1002', payout: null },
    ]);
  });

  it('put a donation in no payout where its donation report writes 0', () => {
    const { rows, unread } = read(
      [
        '"Donation ref","Donation date","Payment type","Donation auth currency code","Donation auth amount","Donation payment reference","Donation payment reference date","Gift aid amount","Transaction status"',
        '"2001","01/12/2026 00:00:00","Visa","GBP","17.000000","0","","3.500000","Complete"',
      ].join('\n'),
    );
    expect(unread).toEqual([]);
    expect(rows).toMatchObject([
      {
        reference: '2001',
        takenOn: '2026-12-01',
        amountMinor: 1700,
        giftAidMinor: 0,
        payout: null,
      },
    ]);
  });

  it('make each row of the Gift Aid report Gift Aid with its own fee, and never the donation again', () => {
    const report = [
      'Donation Ref,Donation Date,Donation Amount,Donation Payment Reference,Gross Gift Aid Payable,Net Gift Aid Amount Paid,Gift Aid Payment Reference,Gift Aid Payment Reference Date',
      '1001,01/12/2026,20.00,JG55,5.00,4.75,JG61,15/12/2026',
    ].join('\n');
    expect(read(report).rows).toMatchObject([
      {
        kind: 'gift_aid',
        reference: '1001',
        amountMinor: 500,
        feeMinor: 25,
        payout: { reference: 'JG61', on: '2026-12-15' },
      },
    ]);
    const own = read(report, 'justgiving', false);
    expect(own.rows).toEqual([]);
    expect(own.unread).toHaveLength(1);
  });
});

describe('Enthuse’s own columns', () => {
  const report = [
    'Payment ID,Payment Date,Payment Transaction Type,Payment Category,Payment Currency,Payment Amount,Payout Net Amount,Gift Aid Amount,Gift Aid Status,Payout ID,Payout Paid On',
    'E1,01/12/2026,Payment,Donation,GBP,20.00,24.40,5.00,Submitted,po_9,08/12/2026',
    'E2,01/12/2026,Payment,Donation,GBP,20.00,19.40,5.00,Unclaimed,po_9,08/12/2026',
    'E3,02/12/2026,Payment,Donation,GBP,20.00,19.40,5.00,Submitted,po_9,08/12/2026',
    'E4,02/12/2026,Payment,Event ticket,GBP,12.00,11.60,,N/A,po_9,08/12/2026',
    'E5,02/12/2026,Unpaid,Donation,GBP,9.00,,,N/A,,',
  ].join('\n');

  it('count Gift Aid only where Enthuse claimed it and it came with the donation', () => {
    const { rows, passed } = read(report, 'enthuse');
    expect(passed).toBe(1);
    expect(rows).toMatchObject([
      { reference: 'E1', giftAidMinor: 500, feeMinor: 60, giftAidLeft: false },
      { reference: 'E2', giftAidMinor: 0, feeMinor: 60, giftAidLeft: true },
      { reference: 'E3', giftAidMinor: 0, feeMinor: 60, giftAidLeft: false },
      { reference: 'E4', kind: 'other_in', amountMinor: 1200, feeMinor: 40 },
    ]);
  });

  it('make the payout come to what the bank got, tickets and all', () => {
    expect(payoutsIn(read(report, 'enthuse').rows)).toMatchObject([
      { reference: 'po_9', payments: 3, amountMinor: 2440 + 1940 + 1940 + 1160 },
    ]);
  });
});

describe('a row that was in a payout, whatever the site calls it', () => {
  const heading =
    'Payment ID,Payment Date,Payment Transaction Type,Payment Amount,Payout Net Amount,Payout ID,Payout Paid On';

  it('is money that went back where it took money out, and is asked about where it did not', () => {
    const { rows, unread, passed } = read(
      [
        heading,
        'E1,01/12/2026,Unpaid,-40.00,-40.00,po_1,03/12/2026',
        'E2,01/12/2026,Unpaid,40.00,38.80,po_1,03/12/2026',
        'E3,01/12/2026,Unpaid,40.00,0.00,po_1,03/12/2026',
        'E4,01/12/2026,Unpaid,40.00,38.80,,',
      ].join('\n'),
      'enthuse',
    );
    expect(rows).toMatchObject([{ reference: 'E1', kind: 'refund', amountMinor: 4000 }]);
    expect(unread).toMatchObject([{ line: 3 }]);
    expect(passed).toBe(2);
  });
});

describe('an amount in another currency than the file', () => {
  it('is listed, whichever of its amounts says so', () => {
    const { rows, unread } = read(
      [
        'Donation Reference,Donation Date,Donation Amount,Fee,Net Amount',
        'D1,01/12/2026,€20.00,€0.40,€19.60',
        'D2,01/12/2026,20.00,0.40,EUR 19.60',
        'D3,01/12/2026,£20.00,£0.40,£19.60',
        'D4,01/12/2026,-€5.00,,-€5.00',
      ].join('\n'),
    );
    expect(rows.map(({ reference }) => reference)).toEqual(['D3']);
    expect(unread).toEqual([2, 3, 5].map((line) => ({ line, why: 'It is in EUR, not GBP.' })));
  });
});

describe('a dispute in an Enthuse file', () => {
  const kinds = (...lines: string[]) => {
    const { rows, unread } = read(
      [
        'Payment ID,Payment Date,Payment Transaction Type,Payment Amount,Payout Net Amount,Payout ID,Payout Paid On',
        ...lines,
      ].join('\n'),
      'enthuse',
    );
    return { kinds: rows.map(({ kind }) => kind), unread: unread.map(({ line }) => line) };
  };

  it('was won where the money came back, and lost where it went out', () => {
    expect(
      kinds(
        'E1,01/12/2026,Dispute,-40.00,-55.00,po_1,03/12/2026',
        'E2,01/12/2026,Dispute,40.00,40.00,po_1,03/12/2026',
        'E3,01/12/2026,Dispute,40.00,-40.00,po_1,03/12/2026',
      ),
    ).toEqual({ kinds: ['dispute', 'dispute_won', 'dispute'], unread: [] });
  });

  it('is asked about where nothing in the file is below zero', () => {
    expect(
      kinds(
        'E1,01/12/2026,Payment,20.00,19.00,po_1,03/12/2026',
        'E2,01/12/2026,Dispute,40.00,40.00,po_1,03/12/2026',
        'E3,01/12/2026,Refund,10.00,10.00,po_1,03/12/2026',
      ),
    ).toEqual({ kinds: ['payment', 'refund'], unread: [3] });
  });
});

describe('rows with no payout', () => {
  const { rows } = read(
    [
      'Donation Reference,Donation Date,Type,Donation Amount,Gift Aid Amount,Net Amount,Payment Category',
      'D1,01/12/2026,Donation,27.50,7.50,34.00',
      'D2,02/12/2026,Donation,15.00,,14.39',
      'D3,02/12/2026,Gift Aid,-2.00,,',
      'D4,02/12/2026,Payment,5.00,,5.00,Ticket',
    ].join('\n'),
  );

  it('go in one payout, to the penny, where somebody says which day they arrived', () => {
    expect(reached(rows)).toBe(3400 + 1439 - 200 + 500);
    const taken = rowsToTake(rows, '2026-12-08');
    expect(payoutsIn(taken)).toEqual([
      { reference: '2026-12-08 D1', on: '2026-12-08', payments: 2, amountMinor: 5139 },
    ]);
  });

  it('wait without one until then, and leave out what is no gift', () => {
    const taken = rowsToTake(rows, null);
    expect(taken.map(({ reference, payout }) => [reference, payout])).toEqual([
      ['D1', null],
      ['D2', null],
      ['D3', null],
    ]);
  });
});

describe('a file with its days written month first', () => {
  it('says so, because the days it could read may be wrong too', () => {
    const month = read(
      'Donation Reference,Donation Date,Donation Amount\nD1,03/04/2026,20.00\nD2,04/25/2026,20.00',
    );
    expect(month.monthFirst).toBe(true);
    expect(month.unread).toEqual([{ line: 3, why: '“04/25/2026” is written month first.' }]);
    expect(
      read('Donation Reference,Donation Date,Donation Amount\nD1,25/04/2026,20.00').monthFirst,
    ).toBe(false);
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
