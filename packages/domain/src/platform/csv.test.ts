// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { cellWords, columnsNamed, csvRecords, distinctCells, readCsvRows, readDay } from './csv.ts';

const cellsOf = (file: string) => readCsvRows(file).map(({ cells }) => cells);

describe('csvRecords', () => {
  it('reads quoted cells, doubled quotes and any line ending', () => {
    expect(csvRecords('a,"b, c","say ""hi"""\r\nd,e,f\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['d', 'e', 'f'],
    ]);
  });

  it('keeps a line break inside quotes, and drops a byte order mark', () => {
    expect(csvRecords('\uFEFFname,note\r"Mill Lane","two\nlines"')).toEqual([
      ['name', 'note'],
      ['Mill Lane', 'two\nlines'],
    ]);
  });

  it('reads an empty file as no records', () => {
    expect(csvRecords('')).toEqual([]);
  });
});

describe('distinctCells', () => {
  const rows = [['CIO', 'a; b'], [' CIO ', 'b;c'], ['', ''], ['Trust']];

  it('lists each word once in the order it first appears, without blanks', () => {
    expect(distinctCells(rows, 0, 10)).toEqual(['CIO', 'Trust']);
  });

  it('splits a cell that holds several words', () => {
    expect(distinctCells(rows, 1, 10, ';')).toEqual(['a', 'b', 'c']);
  });

  it('stops at the limit', () => {
    expect(distinctCells(rows, 1, 2, ';')).toEqual(['a', 'b']);
  });
});

describe('a file someone chooses', () => {
  it('is read with its quotes, its line endings and whichever mark parts its values', () => {
    expect(cellsOf('\uFEFFName,Amount\r\n"Morgan, ""Ada""","1,040.00"\r\n\r\n')).toEqual([
      ['Name', 'Amount'],
      ['Morgan, "Ada"', '1,040.00'],
    ]);
    expect(cellsOf('a;b\n"one\ntwo";3')).toEqual([
      ['a', 'b'],
      ['one\ntwo', '3'],
    ]);
    expect(cellsOf('a\tb')).toEqual([['a', 'b']]);
    expect(cellsOf('')).toEqual([]);
  });

  it('has days as people write them, day first', () => {
    for (const day of [
      '2026-03-04',
      '2026-03-04T10:00:00Z',
      '4/3/2026',
      '04.03.26',
      '4 Mar 2026',
    ]) {
      expect(readDay(day)).toBe('2026-03-04');
    }
    for (const day of ['', '31/02/2026', '3/14/2026', '4 Foo 2026', 'yesterday']) {
      expect(readDay(day)).toBeNull();
    }
  });

  it('has the number a spreadsheet gives each row, blank ones counted', () => {
    expect(readCsvRows('a,b\r\n\r\n,\n"c\nd",e')).toEqual([
      { row: 1, cells: ['a', 'b'] },
      { row: 4, cells: ['c\nd', 'e'] },
    ]);
  });

  it('reads a month by its name or the start of it, and nothing that only begins like one', () => {
    for (const day of ['4 March 2026', '04-Mar-2026', '4 mar 26']) {
      expect(readDay(day)).toBe('2026-03-04');
    }
    expect(readDay('1 Sept 2026')).toBe('2026-09-01');
    for (const day of ['4 Marzipan 2026', '4 Ma 2026', '1 Febtember 2026']) {
      expect(readDay(day)).toBeNull();
    }
  });

  it('keeps the rows after a quotation mark that is never closed', () => {
    expect(readCsvRows('Name,Note\nAda,"12 inch\nBo,fine\nCy,"a ""b"" c"\n')).toEqual([
      { row: 1, cells: ['Name', 'Note'] },
      { row: 2, cells: ['Ada', '"12 inch'] },
      { row: 3, cells: ['Bo', 'fine'] },
      { row: 4, cells: ['Cy', 'a "b" c'] },
    ]);
    expect(cellsOf('a,"')).toEqual([['a', '"']]);
    expect(cellsOf('a,"b""')).toEqual([['a', '"b""']]);
  });

  it('finds what separates the values, whatever a quoted heading holds', () => {
    expect(cellsOf('"Name, in full";Amount\nAda;12,50\n')).toEqual([
      ['Name, in full', 'Amount'],
      ['Ada', '12,50'],
    ]);
    expect(cellsOf('Name\tAmount\nAda\t1\n')).toEqual([
      ['Name', 'Amount'],
      ['Ada', '1'],
    ]);
  });

  it('has the words of a cell on one line, without the marks nobody can see', () => {
    expect(cellWords(' Thank you\r\nfor all\tyou do\u2028always ')).toBe(
      'Thank you for all you do always',
    );
    expect(cellWords('Zero\u200Bwidth\u00AD \u200Eand\uFEFF\u00A0more')).toBe('Zerowidth and more');
    expect(cellWords('Zoë O’Brien 🎉')).toBe('Zoë O’Brien 🎉');
  });

  it('has its columns found by the headings they are known by', () => {
    const headings = { on: ['date', 'paid on'], who: ['name', 'full name'] };
    expect(columnsNamed([' Paid_On ', 'Something else', 'FULL  NAME'], headings)).toEqual({
      on: 0,
      who: 2,
    });
    expect(columnsNamed([], headings)).toEqual({});
  });
});
