// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  distinctValues,
  guessMapping,
  guessOutcome,
  historyPages,
  mappedHeadings,
  readHistoryFile,
  type HistoryFile,
} from './file.ts';
import { readAmount, readDate } from './values.ts';
import { HISTORY_PAGE, historyPageSchema, rowsOfPage } from './routes.ts';

const csv = [
  'Application ID,Organisation,Received,Status,Amount awarded,Project summary,Notes',
  'A-1,Ashby Trust,03/04/2019,Approved,"£12,500",A new roof,',
  ',,,,,,',
  'A-2,Brook Trust,2019-04-05,Rejected,,"Said ""no""",x',
].join('\r\n');

const file = readHistoryFile(csv) as HistoryFile;

describe('a history file', () => {
  it('reads headings and rows, leaving blank lines out', () => {
    expect(file.headings).toHaveLength(7);
    expect(file.rows).toHaveLength(2);
    expect(file.rows[1]?.[5]).toBe('Said "no"');
  });

  it('refuses a file it cannot map', () => {
    expect(readHistoryFile('')).toEqual({ refusal: 'The file is empty.' });
    expect(readHistoryFile('A,A\n1,2')).toHaveProperty('refusal');
    expect(readHistoryFile('A,,B\n1,2,3')).toHaveProperty('refusal');
    expect(readHistoryFile('A,B')).toHaveProperty('refusal');
  });

  it('reads a heading wrapped over two lines as one heading on one line', () => {
    expect(readHistoryFile('"Amount\nawarded",\tRef \n10,A-1')).toMatchObject({
      headings: ['Amount awarded', 'Ref'],
    });
  });

  it('guesses a mapping from the headings, and keeps an earlier one where it fits', () => {
    const mapping = guessMapping('applications', file.headings);
    if (mapping.kind !== 'applications') throw new Error('An applications mapping was expected.');
    expect(mapping).toMatchObject({
      columns: {
        reference: 'Application ID',
        organisationName: 'Organisation',
        submittedOn: 'Received',
        outcome: 'Status',
        awarded: 'Amount awarded',
        round: null,
        answers: [],
      },
    });
    const again = guessMapping('applications', file.headings, {
      ...mapping,
      columns: { ...mapping.columns, answers: ['Project summary', 'Gone'] },
      outcomes: [{ value: 'Approved', outcome: 'accepted' }],
    });
    expect(again.kind === 'applications' && again.columns.answers).toEqual(['Project summary']);
    expect(again.kind === 'applications' && again.outcomes).toHaveLength(1);
  });

  it('takes the NUL characters out of a cell, which no record can hold', () => {
    const page = { headings: ['Ref', 'Org'], rows: [{ row: 1, cells: ['A\u0000-1', '\u0000'] }] };
    expect(rowsOfPage(page)).toEqual([{ row: 1, line: null, cells: { Ref: 'A-1', Org: '' } }]);
  });

  it('sends each row with the row its spreadsheet shows it on', () => {
    const mapping = guessMapping('applications', file.headings);
    // Two blank rows above the second row of history: it is on row 5.
    const gappy: HistoryFile = { ...file, rows: file.rows.slice(0, 2), lines: [2, 5] };
    const [page] = [...historyPages(gappy, mapping)];
    expect(page?.rows.map(({ row, line }) => [row, line])).toEqual([
      [1, 2],
      [2, 5],
    ]);
    expect(rowsOfPage(historyPageSchema.parse(page)).map(({ row, line }) => [row, line])).toEqual([
      [1, 2],
      [2, 5],
    ]);
    // A browser on an earlier release sends no line, and its page is still taken.
    const older = { headings: page?.headings ?? [], rows: [{ row: 1, cells: ['A-1'] }] };
    expect(rowsOfPage(historyPageSchema.parse(older))[0]?.line).toBeNull();
    expect(
      historyPageSchema.safeParse({ ...older, rows: [{ row: 1, line: 1, cells: [] }] }).success,
    ).toBe(false);
  });

  it('sends only the mapped columns, in pages the API takes', () => {
    const mapping = guessMapping('applications', file.headings);
    expect(mappedHeadings(mapping)).not.toContain('Notes');
    const pages = [...historyPages(file, mapping)];
    expect(pages).toHaveLength(1);
    const page = historyPageSchema.parse(pages[0]);
    expect(rowsOfPage(page)[0]?.cells).toMatchObject({
      'Application ID': 'A-1',
      Received: '03/04/2019',
    });
    expect([...historyPages(file, mapping, 2)][0]?.rows.map((row) => row.row)).toEqual([2]);

    const long: HistoryFile = {
      headings: file.headings,
      rows: Array.from({ length: HISTORY_PAGE * 2 + 1 }, (_, index) => [`A-${String(index)}`]),
      lines: Array.from({ length: HISTORY_PAGE * 2 + 1 }, (_, index) => index + 2),
    };
    expect([...historyPages(long, mapping)].map((item) => item.rows.length)).toEqual([
      HISTORY_PAGE,
      HISTORY_PAGE,
      1,
    ]);
  });

  it('lists a column’s values and guesses what each outcome means', () => {
    expect(distinctValues(file, 'Status')).toEqual(['Approved', 'Rejected']);
    expect(
      ['Approved', 'Rejected', 'Withdrawn', 'Reserve list', 'Pending', 'Banana'].map(guessOutcome),
    ).toEqual(['accepted', 'declined', 'withdrawn', 'waitlisted', 'undecided', null]);
    expect(guessOutcome('Not funded')).toBe('declined');
  });
});

describe('where each row is in the spreadsheet', () => {
  it('counts the blank lines above a row, and a value over two lines as one row', () => {
    const read = readHistoryFile('Ref,Note\nA-1,x\n\n,,\nA-2,"two\nlines"\n\nA-3,y\n');
    expect(read).toMatchObject({
      rows: [
        ['A-1', 'x'],
        ['A-2', 'two\nlines'],
        ['A-3', 'y'],
      ],
      lines: [2, 5, 7],
    });
  });
});

describe('a file a spreadsheet saved another way', () => {
  it('is read with semicolons or tabs between its columns', () => {
    expect(
      readHistoryFile('Reference;Organisation;Awarded\r\nOLD-1;"Mill; Lane";12,50\r\n'),
    ).toEqual({
      headings: ['Reference', 'Organisation', 'Awarded'],
      rows: [['OLD-1', 'Mill; Lane', '12,50']],
      lines: [2],
    });
    expect(readHistoryFile('Reference\tOrganisation\nOLD-1\tMill, Lane\n')).toEqual({
      headings: ['Reference', 'Organisation'],
      rows: [['OLD-1', 'Mill, Lane']],
      lines: [2],
    });
  });

  it('keeps a quotation mark in the middle of a value, and the rows after it', () => {
    expect(readHistoryFile('Reference,Organisation\nOLD-1,Imp 5" Pipe Club\nOLD-2,Next\n')).toEqual(
      {
        headings: ['Reference', 'Organisation'],
        rows: [
          ['OLD-1', 'Imp 5" Pipe Club'],
          ['OLD-2', 'Next'],
        ],
        lines: [2, 3],
      },
    );
  });
});

describe('reading cells', () => {
  it('reads dates in ISO and by the file’s day order, refusing what is not a day', () => {
    expect(readDate('2019-04-03', 'day_first')).toBe('2019-04-03');
    expect(readDate('2019-04-03T10:15:00Z', 'month_first')).toBe('2019-04-03');
    expect(readDate('03/04/2019', 'day_first')).toBe('2019-04-03');
    expect(readDate('03/04/2019', 'month_first')).toBe('2019-03-04');
    expect(readDate('31/02/2019', 'day_first')).toBeNull();
    expect(readDate('03/04/19', 'day_first')).toBeNull();
    expect(readDate('soon', 'day_first')).toBeNull();
  });

  it('reads amounts in minor units, refusing what is not one', () => {
    expect(readAmount('£12,500', 'GBP')).toBe(1_250_000);
    expect(readAmount('12500.5', 'GBP')).toBe(1_250_050);
    expect(readAmount('EUR 1,200.00', 'EUR')).toBe(120_000);
    expect(readAmount('1,200.00 eur', 'EUR')).toBe(120_000);
    expect(readAmount('1,200.00 eur', 'GBP')).toBeNull();
    expect(readAmount('1200', 'JPY')).toBe(1200);
    // One in another currency is not read as this one's (#795).
    expect(readAmount('EUR 1,200.00', 'GBP')).toBeNull();
    expect(readAmount('€1,200.00', 'GBP')).toBeNull();
    expect(readAmount('£1,200.00', 'EUR')).toBeNull();
    expect(readAmount('$1,200.00', 'CAD')).toBe(120_000);
    expect(readAmount('12.345', 'GBP')).toBeNull();
    expect(readAmount('12.3400', 'GBP')).toBe(1234);
    expect(readAmount('1 200,00', 'EUR')).toBeNull();
    expect(readAmount('0', 'GBP')).toBeNull();
    expect(readAmount('-5', 'GBP')).toBeNull();
  });

  // #864: a file with semicolons between its columns comes from a program
  // that writes twenty-five thousand as "25.000". Read as pounds and pence it
  // would be kept as twenty-five, a thousand times too small, with nothing said.
  it('refuses an amount whose full stop could be setting off thousands', () => {
    for (const amount of ['25.000', '£25.000', '1.250.000', '12.340', 'EUR 250.000']) {
      expect(readAmount(amount, 'GBP')).toBeNull();
      expect(readAmount(amount, 'EUR')).toBeNull();
    }
    expect(readAmount('25.000', 'JPY')).toBeNull();
    // The amount is plainly under one, or has no group of three.
    expect(readAmount('0.500', 'GBP')).toBe(50);
    expect(readAmount('25.00', 'GBP')).toBe(2500);
    expect(readAmount('25,000.000', 'GBP')).toBe(2_500_000);
    expect(readAmount('2500.000', 'GBP')).toBe(250_000);
  });
});
