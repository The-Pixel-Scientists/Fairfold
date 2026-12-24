// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { csvRecords, distinctCells } from './csv.ts';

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
