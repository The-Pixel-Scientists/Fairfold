// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { firstRecord, guessMapping } from './columns.ts';

describe('firstRecord', () => {
  it('reads the cells of the first line only', () => {
    expect(firstRecord('First name,Last name,Email\r\nAmara,Testfield,a@example.org\r\n')).toEqual([
      'First name',
      'Last name',
      'Email',
    ]);
  });

  it('reads quoted cells, doubled quotes and commas and line breaks inside quotes', () => {
    expect(firstRecord('"Name, legal","Say ""hi""","Two\nlines",Town\nnext')).toEqual([
      'Name, legal',
      'Say "hi"',
      'Two\nlines',
      'Town',
    ]);
  });

  it('drops a byte order mark, and reads an empty file as no columns', () => {
    expect(firstRecord('﻿email')).toEqual(['email']);
    expect(firstRecord('')).toEqual([]);
  });

  it('keeps no more than the import takes', () => {
    expect(
      firstRecord(Array.from({ length: 80 }, (_, i) => `c${String(i)}`).join(',')),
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
});
