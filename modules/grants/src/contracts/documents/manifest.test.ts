// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { csvRecords, manifestDate, parseManifest } from './manifest.ts';

describe('a historic file manifest', () => {
  it('reads quoted cells, doubled quotes and any line ending', () => {
    expect(csvRecords('a,"b, c","say ""hi"""\r\nd,e,f\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['d', 'e', 'f'],
    ]);
  });

  it('numbers good rows in order and lists the lines with problems', () => {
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
        row: 1,
        fileName: 'report.pdf',
        reference: 'GB-CHC-1234567',
        label: 'Annual report',
        documentOn: '2019-06-30',
      },
      { row: 2, fileName: 'letter.pdf', reference: 'OLD-43', label: null, documentOn: null },
    ]);
    expect(parsed.problems.map((problem) => problem.line)).toEqual([3, 4]);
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
