// SPDX-License-Identifier: AGPL-3.0-or-later

import { readCsvRows } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { guessStatementColumns } from '../../contracts/index.ts';
import { headingRow, readStatement } from './rows.ts';

const readFile = (file: string) => {
  const rows = readCsvRows(file);
  const from = rows.slice(headingRow(rows));
  return readStatement(from, guessStatementColumns(from[0]?.cells ?? []), {
    headings: true,
    today: '2026-12-01',
    currency: 'GBP',
  });
};

describe('a bank statement', () => {
  it('is read from its headings down, with money going out left behind', () => {
    const { read, unread, out } = readFile(
      [
        'Account name:,Members account',
        'Balance:,"1,240.00"',
        '',
        'Date,Transaction description,Paid out,Paid in,Balance',
        '03 Nov 2026,ADA MORGAN HCF-0012,,40.00,1240.00',
        '04/11/2026,RENT,300.00,,940.00',
        '05/11/2026,CARD REFUND,,"£1,040.50",1980.50',
        'Pending,NOOR HADDAD,,40.00,2020.50',
        '06/11/2026,LEE PARK,,forty,2020.50',
        '06/12/2026,SAM OKORO,,40.00,2020.50',
      ].join('\n'),
    );
    expect(read).toEqual([
      { line: 5, paidOn: '2026-11-03', amountMinor: 4_000, words: 'ADA MORGAN HCF-0012' },
      { line: 7, paidOn: '2026-11-05', amountMinor: 104_050, words: 'CARD REFUND' },
    ]);
    expect(unread).toEqual([
      { line: 8, why: '“Pending” is not a day we can read.' },
      { line: 9, why: '“forty” is not an amount we can read.' },
      { line: 10, why: 'Its day is in the future.' },
    ]);
    expect(out).toBe(1);
  });

  it('is read where one column holds money both ways', () => {
    const { read, out } = readFile(
      [
        'Date,Amount,Description,Counter Party',
        '2026-11-03,+40.00,SUBS\t2026,A MORGAN',
        '2026-11-03,40.00 CR,SUBS,N HADDAD',
        '2026-11-04,-12.50,STAMPS,POST OFFICE',
        '2026-11-04,(12.50),STAMPS,POST OFFICE',
        '2026-11-04,£-12.50,STAMPS,POST OFFICE',
        '2026-11-04,12.50 DR,STAMPS,POST OFFICE',
        '2026-11-04,0.00,INTEREST,',
      ].join('\n'),
    );
    expect(read.map(({ words, amountMinor }) => [words, amountMinor])).toEqual([
      ['SUBS 2026 A MORGAN', 4_000],
      ['SUBS N HADDAD', 4_000],
    ]);
    expect(out).toBe(5);
  });

  it('starts at its first row where nothing looks like a heading', () => {
    expect(headingRow(readCsvRows('03/11/2026,40.00,ADA MORGAN'))).toBe(0);
  });
});
