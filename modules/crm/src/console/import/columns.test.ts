// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CustomField, ImportMatching } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import {
  columnsToSave,
  fieldsOf,
  guessMapping,
  mappingFrom,
  meaningSoFar,
  readCsvFile,
  withMeaning,
  wordsToMatch,
} from './columns.ts';

const region: CustomField = {
  key: 'region',
  label: 'Region served',
  help: '',
  type: 'multi_choice',
  records: ['organisation'],
  classification: 'internal',
  options: [
    { key: 'north', label: 'North' },
    { key: 'south', label: 'South' },
  ],
};

const matching: ImportMatching = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Old database',
  source: null,
  kind: 'organisations',
  columns: [
    { field: 'name', heading: 'Account name' },
    { field: 'town', heading: 'City' },
    { field: 'own.region', heading: 'Area' },
    { field: 'own.gone', heading: 'Area' },
  ],
  choices: [],
  dates: 'day_first',
  savedAt: '2026-11-19T10:00:00.000Z',
  savedBy: null,
};

describe('readCsvFile', () => {
  it('reads the headings on one line each, and keeps every record', () => {
    const file = readCsvFile('"Name, legal","Two\nlines", Town \r\nMill Trust,x,Northfield\r\n');
    expect(file.headings).toEqual(['Name, legal', 'Two lines', 'Town']);
    expect(file.records).toHaveLength(2);
  });

  it('reads an empty file as no columns, and no more columns than the import takes', () => {
    expect(readCsvFile('').headings).toEqual([]);
    expect(
      readCsvFile(Array.from({ length: 80 }, (_, i) => `c${String(i)}`).join(',')).headings,
    ).toHaveLength(50);
  });
});

describe('guessMapping', () => {
  it('matches headings to fields, by id, by words or by a usual alternative', () => {
    expect(
      guessMapping('person', ['Surname', 'First name', 'Notes', 'E-mail address', 'Mobile']),
    ).toEqual({ given_name: 2, family_name: 1, email: 4, phone: 5 });
  });

  it('guesses each column for one field at most, and leaves out what it cannot match', () => {
    expect(guessMapping('organisation', ['Organisation', 'Town', 'City', 'Postcode'])).toEqual({
      name: 1,
      town: 2,
      postcode: 4,
    });
  });

  it("finds the funder's own fields by name, and the column of ids", () => {
    expect(guessMapping('organisation', ['Record ID', 'Name', 'Region served'], [region])).toEqual({
      reference: 1,
      name: 2,
      'own.region': 3,
    });
  });
});

describe('a saved matching', () => {
  it('finds its headings in any order and case, and leaves out what is not there', () => {
    expect(
      mappingFrom(matching, ['area', 'Notes', 'ACCOUNT NAME'], fieldsOf('organisation', [region])),
    ).toEqual({ name: 3, 'own.region': 1 });
  });

  it('is saved by heading', () => {
    expect(columnsToSave([['name', 2]], ['Id', 'Name'])).toEqual([
      { field: 'name', heading: 'Name' },
    ]);
  });

  it('is refused for a column with no heading, or the heading of an earlier one', () => {
    expect(columnsToSave([['name', 2]], ['Id', ''])).toBe(2);
    expect(columnsToSave([['town', 2]], ['Address', 'address'])).toBe(2);
  });
});

describe('the words a file uses', () => {
  const rows = [
    ['CIO', 'North; Up the road'],
    ['registered charity', 'south'],
    ['', 'North'],
  ];

  it('asks only about the ones the import does not know', () => {
    expect(wordsToMatch('legal_form', 1, rows, [])).toEqual({
      words: ['CIO'],
      blanks: true,
      tooMany: false,
    });
    expect(wordsToMatch('own.region', 2, rows, [region])).toEqual({
      words: ['Up the road'],
      blanks: false,
      tooMany: false,
    });
  });

  it('says when a column holds more words than a list would', () => {
    const many = Array.from({ length: 80 }, (_, index) => [`Trust ${String(index)}`]);
    const found = wordsToMatch('legal_form', 1, many, []);
    expect(found.words).toHaveLength(60);
    expect(found.tooMany).toBe(true);
  });

  it('keeps one meaning for a word, whatever its case, and can take it away', () => {
    const once = withMeaning([], 'legal_form', 'CIO', 'other');
    const twice = withMeaning(once, 'legal_form', 'cio', 'charitable_incorporated_organisation');
    expect(twice).toHaveLength(1);
    expect(meaningSoFar(twice, 'legal_form', 'CIO')).toBe('charitable_incorporated_organisation');
    expect(withMeaning(twice, 'legal_form', 'CIO', '')).toEqual([]);
    expect(meaningSoFar([], 'legal_form', 'CIO')).toBe('');
  });
});
