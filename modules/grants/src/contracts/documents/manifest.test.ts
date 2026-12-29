// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { manifestDate, parseManifest } from './manifest.ts';

describe('a historic file manifest', () => {
  it('numbers every row as a spreadsheet shows it, and lists the ones with problems', () => {
    const parsed = parseManifest(
      [
        'File,Reference,Label,Date',
        'report.pdf,GB-CHC-1234567,Annual report,30/06/2019',
        'folder/deed.pdf,GB-CHC-1,,',
        'minutes.docx,OLD-42,,2019-02-30',
        'letter.pdf,OLD-43,,',
      ].join('\n'),
    );
    expect(parsed.refusal).toBeNull();
    expect(parsed.rows).toEqual([
      {
        row: 2,
        fileName: 'report.pdf',
        reference: 'GB-CHC-1234567',
        label: 'Annual report',
        documentOn: '2019-06-30',
      },
      { row: 5, fileName: 'letter.pdf', reference: 'OLD-43', label: null, documentOn: null },
    ]);
    expect(parsed.problems.map((problem) => problem.line)).toEqual([3, 4]);
  });

  it('says what is wrong with a row in its own words', () => {
    const parsed = parseManifest(
      [
        'File,Reference',
        ',OLD-1',
        `${'x'.repeat(256)}.pdf,OLD-2`,
        'folder\\deed.pdf,OLD-3',
        'deed.pdf,',
        `deed.pdf,${'9'.repeat(201)}`,
      ].join('\n'),
    );
    expect(parsed.rows).toEqual([]);
    expect(parsed.problems).toEqual([
      { line: 2, message: 'It has no file name.' },
      { line: 3, message: 'The file name is too long: 255 characters at most.' },
      { line: 4, message: 'Give the file name alone, without a folder.' },
      { line: 5, message: 'Give the reference of the grant or organisation.' },
      { line: 6, message: 'The reference is too long: 200 characters at most.' },
    ]);
  });

  it('reads a manifest with semicolons between its columns', () => {
    const parsed = parseManifest('File;Reference;Date\r\nreport.pdf;OLD-1;30/06/2019\r\n');
    expect(parsed.refusal).toBeNull();
    expect(parsed.rows).toEqual([
      { row: 2, fileName: 'report.pdf', reference: 'OLD-1', label: null, documentOn: '2019-06-30' },
    ]);
  });

  it('counts blank lines, so a row keeps the number its spreadsheet gives it', () => {
    const parsed = parseManifest(
      'File,Reference\r\n\r\na.pdf,OLD-1\r\n,,\r\nb/c.pdf,OLD-2\r\nd.pdf,OLD-3\r\n',
    );
    expect(parsed.rows.map(({ row, fileName }) => [row, fileName])).toEqual([
      [3, 'a.pdf'],
      [6, 'd.pdf'],
    ]);
    expect(parsed.problems.map(({ line }) => line)).toEqual([5]);
  });

  it('refuses a file without the columns it needs', () => {
    expect(parseManifest('Name,Notes\na,b').refusal).toMatch(/File column/);
    expect(parseManifest('').refusal).toMatch(/empty/);
  });

  it('takes only real dates', () => {
    expect(manifestDate('2024-02-29')).toBe('2024-02-29');
    expect(manifestDate('29/02/2023')).toBeNull();
    expect(manifestDate('1/7/2020')).toBe('2020-07-01');
  });
});
