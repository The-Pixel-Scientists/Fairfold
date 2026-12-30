// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { namedAs, rowsByFileName } from './pairing.ts';

const row = (id: number, fileName: string) => ({ id, fileName });

describe('pairing chosen files with manifest rows', () => {
  it('finds a row by its file name as written, however the accents are composed', () => {
    const find = rowsByFileName([
      row(1, 'report.pdf'),
      row(2, 'Caf\u00e9.pdf'),
      row(3, 'report.pdf'),
    ]);
    expect(find('report.pdf').map(({ id }) => id)).toEqual([1, 3]);
    expect(find('Cafe\u0301.pdf').map(({ id }) => id)).toEqual([2]);
    expect(find('other.pdf')).toEqual([]);
  });

  it('finds a row whose name differs only in its capitals, as Windows would', () => {
    const find = rowsByFileName([row(1, 'AWARD-LETTER.PDF'), row(2, 'Minutes.docx')]);
    expect(find('Award-Letter.pdf').map(({ id }) => id)).toEqual([1]);
    expect(find('minutes.DOCX').map(({ id }) => id)).toEqual([2]);
  });

  it('prefers the name as written, and never guesses between two that differ in capitals', () => {
    const find = rowsByFileName([row(1, 'Report.pdf'), row(2, 'REPORT.pdf')]);
    expect(find('Report.pdf').map(({ id }) => id)).toEqual([1]);
    expect(find('REPORT.pdf').map(({ id }) => id)).toEqual([2]);
    expect(find('report.pdf')).toEqual([]);
  });

  it('sends a file under the name its row gives it', () => {
    const file = new File(['%PDF-1.4'], 'Award-Letter.pdf', { type: 'application/pdf' });
    expect(namedAs(file, 'Award-Letter.pdf')).toBe(file);
    const renamed = namedAs(file, 'AWARD-LETTER.PDF');
    expect([renamed.name, renamed.type, renamed.size]).toEqual([
      'AWARD-LETTER.PDF',
      'application/pdf',
      file.size,
    ]);
  });
});
