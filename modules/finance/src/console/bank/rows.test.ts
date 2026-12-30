// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files are made up, laid out the way we understand each bank lays its
// own out. None is a real bank's file, and none has been checked against one.

import { readCsvRows } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { openRows, readBankFile } from './rows.ts';

const settings = { today: '2027-03-31', currency: 'GBP' } as const;
const read = (csv: string) => readBankFile(openRows(readCsvRows(csv)), settings);
const short = (csv: string) =>
  read(csv).read.map(({ leftOn, amountMinor, words }) => [leftOn, amountMinor, words]);

describe('the layouts banks use', () => {
  const layouts: Record<string, string> = {
    'one column for money out (Lloyds, Halifax)': `Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance
04/03/2027,BP,'00-00-00,00000000,HARBOUR FOOD BANK,1250.00,,8750.00
05/03/2027,FPI,'00-00-00,00000000,A GIFT,,40.00,8790.00`,
    'paid out and paid in, below the account (Nationwide)': `"Account Name:","Made up ****00000"
"Account Balance:","£8,790.00"
"Available Balance: ","£8,790.00"

"Date","Transaction type","Description","Paid out","Paid in","Balance"
"04 Mar 2027","Payment to","HARBOUR FOOD BANK","£1,250.00","","£8,750.00"
"05 Mar 2027","Transfer from","A GIFT","","£40.00","£8,790.00"`,
    'money out with a minus sign (Monzo)': `Transaction ID,Date,Time,Type,Name,Amount,Currency,Description,Money Out,Money In
tx_1,04/03/2027,09:00:00,Faster payment,HARBOUR FOOD BANK,-1250.00,GBP,,-1250.00,
tx_2,05/03/2027,09:00:00,Faster payment,A GIFT,40.00,GBP,,,40.00`,
    'one signed value (NatWest, RBS)': `Date,Type,Description,Value,Balance,Account Name,Account Number
04 Mar 2027,BAC,"HARBOUR FOOD BANK",-1250.00,8750.00,"Made up","000000-00000000"
05 Mar 2027,BAC,"A GIFT",40.00,8790.00,"Made up","000000-00000000"`,
    'one signed amount (Barclays)': `Number,Date,Account,Amount,Subcategory,Memo
,04/03/2027,00-00-00 00000000,-1250.00,Funds Transfer,HARBOUR FOOD BANK
,05/03/2027,00-00-00 00000000,40.00,Counter Credit,A GIFT`,
    'no headings (HSBC)': `04/03/2027,HARBOUR FOOD BANK,"-1,250.00"
05/03/2027,A GIFT,40.00`,
    'the payee and the reference apart (Starling)': `Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP)
04/03/2027,HARBOUR FOOD BANK,,FASTER PAYMENT,-1250.00,8750.00
05/03/2027,A GIFT,,FASTER PAYMENT,40.00,8790.00`,
    'both a signed amount and a column for money out (Tide)': `Date,Transaction ID,Transaction description,Reference,Amount,Paid out,Paid in
2027-03-04,a1,HARBOUR FOOD BANK,,-1250.00,1250.00,
2027-03-05,a2,A GIFT,,40.00,,40.00`,
  };
  it.each(Object.entries(layouts))('reads %s', (_, csv) => {
    expect(short(csv)).toEqual([['2027-03-04', 125_000, 'HARBOUR FOOD BANK']]);
    expect(read(csv)).toMatchObject({
      left: 1,
      unread: [],
      days: { first: '2027-03-04', last: '2027-03-05' },
    });
  });

  it('keeps every cell to look in, whichever column is the description', () => {
    const [line] = read('Date,Counter Party,Reference,Amount\n4/3/27,HARBOUR,FF0123456789,-1').read;
    expect(line?.all).toContain('FF0123456789');
    expect(line?.words).toBe('FF0123456789 HARBOUR');
  });
});

describe('amounts and signs', () => {
  it.each([
    '-1250.00',
    '\u22121,250.00',
    '(1,250.00)',
    '£-1,250',
    '-£1,250.00',
    '1250.00-',
    '1250.00 DR',
    '1250.00DR',
    '1,250.00dr',
  ])('reads %s as money going out', (amount) => {
    expect(short(`Date,Description,Amount\n04/03/2027,X,"${amount}"`)).toEqual([
      ['2027-03-04', 125_000, 'X'],
    ]);
  });

  it.each(['1250.00', '+1250.00', '1250.00 CR', '1250.00CR', '0.00', '-0.00', '', '-'])(
    'leaves out %s',
    (amount) => {
      expect(read(`Date,Description,Amount\n04/03/2027,X,"${amount}"`)).toMatchObject({
        read: [],
        unread: [],
        left: 1,
      });
    },
  );

  it('reads a file whose money out has no sign, once someone says so', () => {
    const file = openRows(
      readCsvRows('Date,Description,Amount\n04/03/2027,OUT,50.00\n05/03/2027,IN,-20.00'),
    );
    expect(readBankFile(file, settings).read.map(({ words }) => words)).toEqual(['IN']);
    expect(
      readBankFile({ ...file, sign: 'plus' }, settings).read.map(({ words }) => words),
    ).toEqual(['OUT']);
    const marked = openRows(
      readCsvRows('Date,Description,Amount\n04/03/2027,OUT,50.00DR\n05/03/2027,IN,20.00CR'),
    );
    expect(readBankFile({ ...marked, sign: 'plus' }, settings)).toMatchObject({
      read: [{ words: 'OUT', amountMinor: 5000 }],
      unread: [],
      left: 1,
    });
  });

  it('leaves out rows that give a balance and no amount', () => {
    expect(
      read(`Date,Description,Paid out,Paid in,Balance
01/03/2027,BALANCE BROUGHT FORWARD,,,10000.00
04/03/2027,HARBOUR FOOD BANK,1250.00,,8750.00
31/03/2027,BALANCE CARRIED FORWARD,,,8750.00`),
    ).toMatchObject({ read: [{ line: 3 }], left: 2, unread: [] });
  });

  it("reads another currency's amounts in its own units", () => {
    const file = openRows(readCsvRows('Date,Description,Amount\n04/03/2027,X,-1250'));
    expect(readBankFile(file, { ...settings, currency: 'JPY' }).read[0]?.amountMinor).toBe(1250);
  });
});

describe('a line in another currency (#795)', () => {
  it.each([
    ['-EUR 5,960.00', 'EUR'],
    ['-5,960.00 EUR', 'EUR'],
    ['-€5,440.00', 'EUR'],
    ['$-100.00', 'USD'],
    // In small letters, beside the figure (#964).
    ['-4160.00 eur', 'EUR'],
    ['eur -4160.00', 'EUR'],
  ])('is left out where its amount says %s', (amount, other) => {
    const csv = `Date,Description,Amount\n04/03/2027,X,"${amount}"\n04/03/2027,Y,-£1.00`;
    expect(read(csv)).toMatchObject({
      read: [{ line: 3 }],
      unread: [{ line: 2, why: `It is in ${other}, not GBP.` }],
    });
  });

  it('is read where the small letters are its own currency, or are no currency (#964)', () => {
    const csv = 'Date,Description,Amount\n04/03/2027,X,-1.00 gbp\n04/03/2027,Y,-1.00 abc';
    expect(read(csv)).toMatchObject({
      read: [{ line: 2, amountMinor: 100 }],
      unread: [{ line: 3, why: '“-1.00 abc” is not an amount we can read.' }],
    });
  });

  it('is left out where its own column says so', () => {
    const csv = `Date,Description,Amount,Currency
04/03/2027,A,-1.00,GBP
04/03/2027,B,-2.00,EUR
04/03/2027,C,-3.00,ISK
04/03/2027,D,-4.00,Pounds sterling
04/03/2027,E,-5.00,`;
    expect(read(csv)).toMatchObject({
      read: [{ line: 2 }, { line: 5 }, { line: 6 }],
      unread: [
        { line: 3, why: 'It is in EUR, not GBP.' },
        { line: 4, why: 'It is in ISK, not GBP.' },
      ],
    });
  });

  it('knows a sign or a name in its own column for the currency of the account (#903)', () => {
    const csv = `Date,Description,Amount,Currency
04/03/2027,A,-1.00,$
04/03/2027,B,-2.00,US$
04/03/2027,C,-3.00,US Dollar
04/03/2027,D,-4.00,usd
04/03/2027,E,-5.00,CA$
04/03/2027,F,-6.00,€
04/03/2027,G,-7.00,Canadian dollars`;
    const { read: ours, unread } = readBankFile(openRows(readCsvRows(csv)), {
      ...settings,
      currency: 'USD',
    });
    expect(ours.map(({ line }) => line)).toEqual([2, 3, 4, 5]);
    expect(unread.map(({ why }) => why)).toEqual([
      'It is in CA$, not USD.',
      'It is in EUR, not USD.',
      'It is in Canadian dollars, not USD.',
    ]);
  });

  it('is left out where the heading over the amounts says so', () => {
    const csv = 'Date,Description,Amount (EUR)\n04/03/2027,X,-1.00';
    expect(read(csv).unread).toEqual([{ line: 2, why: 'It is in EUR, not GBP.' }]);
    const euros = readBankFile(openRows(readCsvRows(csv)), { ...settings, currency: 'EUR' });
    expect(euros).toMatchObject({ read: [{ amountMinor: 100 }], unread: [] });
  });
});

describe('days', () => {
  it.each([
    ['03/04/2026', '2026-04-03'],
    ['3/4/26', '2026-04-03'],
    ['03 Apr 2026', '2026-04-03'],
    ['2026-04-03', '2026-04-03'],
  ])('reads %s day first', (day, iso) => {
    expect(read(`Date,Description,Amount\n${day},X,-1`).read[0]?.leftOn).toBe(iso);
  });

  it('says which rows it could not read, by their number in the file', () => {
    expect(
      read(`Date,Description,Amount
13/13/2026,X,-1
04/03/2027,Y,-1.2.3
01/04/2027,Z,-5`).unread,
    ).toEqual([
      { line: 2, why: '“13/13/2026” is not a day we can read.' },
      { line: 3, why: '“-1.2.3” is not an amount we can read.' },
      { line: 4, why: 'Its day is in the future.' },
    ]);
  });
});

it('guesses nothing from a file that is not a bank export', () => {
  expect(openRows(readCsvRows('Name,Email\nA,b'))).toMatchObject({ headings: true, columns: {} });
  expect(openRows([])).toMatchObject({ columns: {} });
});
