// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { plainRules, type ImportColumnField } from '../../contracts/index.ts';
import { cellsOf, checkRow as check, nothingSeen, readStored, type MatchedRecord } from './rows.ts';

const checkRow = (
  target: 'organisation' | 'person',
  mapping: Readonly<Record<string, ImportColumnField>>,
  record: readonly string[],
  seen = nothingSeen(),
  match?: MatchedRecord,
) => check(target, cellsOf(mapping, record), seen, plainRules, match);

const person = { '1': 'given_name', '2': 'family_name', '3': 'email', '4': 'phone' } as const;
const organisation = {
  '1': 'name',
  '2': 'legal_form',
  '3': 'address_line1',
  '4': 'town',
  '5': 'postcode',
  '6': 'identifier_scheme',
  '7': 'identifier',
} as const;

const ADA = ['Ada', 'Quillfeather', 'ada.quillfeather@example.test', '+44 7700 900982'];
const HOUSE = [
  'Quillfeather Gardens',
  'Registered charity',
  '1 Test Lane',
  'Testford',
  'SW1A 1AA',
  '',
  '',
];

describe('checkRow', () => {
  it('passes a valid person and a valid organisation', () => {
    expect(checkRow('person', person, ADA, nothingSeen())).toEqual({
      cells: {
        given_name: 'Ada',
        family_name: 'Quillfeather',
        email: 'ada.quillfeather@example.test',
        phone: '+44 7700 900982',
      },
      errors: [],
    });
    expect(checkRow('organisation', organisation, HOUSE, nothingSeen()).errors).toEqual([]);
  });

  it.each([
    ['=', '=1+1'],
    ['+', '+cmd|calc'],
    ['-', '-2+3x'],
    ['@', '@SUM(A1)'],
    ['a tab', '\tAda'],
    ['a carriage return', '\rAda'],
  ])('refuses a cell that starts with %s and never stores it', (_name, value) => {
    const { cells, errors } = checkRow(
      'person',
      person,
      [value, 'Q', 'q@example.test'],
      nothingSeen(),
    );
    expect(errors).toEqual([{ field: 'given_name', code: 'formula' }]);
    expect(cells).not.toHaveProperty('given_name');
    expect(JSON.stringify({ cells, errors })).not.toContain('calc');
  });

  it('refuses hidden characters and a NUL byte, and does not store them', () => {
    const hidden = checkRow('person', person, ['Ad​a', 'Q', 'q@example.test'], nothingSeen());
    expect(hidden.errors).toEqual([{ field: 'given_name', code: 'hidden_characters' }]);
    expect(hidden.cells).not.toHaveProperty('given_name');
    const nul = checkRow('person', person, ['Ada', 'Q', 'q\0@example.test'], nothingSeen());
    expect(nul.errors).toEqual([{ field: 'email', code: 'hidden_characters' }]);
    expect(nul.cells).not.toHaveProperty('email');
  });

  it('flags a missing required field and an unknown legal form by code', () => {
    const { errors } = checkRow(
      'organisation',
      organisation,
      ['', 'Not a legal form', '1 Test Lane', 'Testford', 'SW1A 1AA', '', ''],
      nothingSeen(),
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        { field: 'name', code: 'required' },
        { field: 'legal_form', code: 'not_in_list' },
      ]),
    );
  });

  it('cuts a very long cell and flags it', () => {
    const { cells, errors } = checkRow(
      'person',
      person,
      ['A'.repeat(5000), 'Q', 'q@example.test'],
      nothingSeen(),
    );
    expect(errors).toEqual([{ field: 'given_name', code: 'too_long' }]);
    expect(cells.given_name).toHaveLength(500);
  });

  it('refuses the same record twice in one file, whatever its case', () => {
    const seen = nothingSeen();
    expect(checkRow('person', person, ADA, seen).errors).toEqual([]);
    const again = [...ADA];
    again[2] = 'ADA.Quillfeather@example.test';
    expect(checkRow('person', person, again, seen).errors).toEqual([
      { field: 'email', code: 'repeated_in_file' },
    ]);
    expect(checkRow('organisation', organisation, HOUSE, seen).errors).toEqual([]);
    expect(checkRow('organisation', organisation, HOUSE, seen).errors).toEqual([
      { field: 'name', code: 'repeated_in_file' },
    ]);
  });

  it('refuses the same record twice whichever apostrophe and spacing its name has', () => {
    const seen = nothingSeen();
    const typed = HOUSE.with(0, "St Mary's  Hall");
    expect(checkRow('organisation', organisation, typed, seen).errors).toEqual([]);
    expect(
      checkRow('organisation', organisation, HOUSE.with(0, 'ST MARY’S HALL'), seen).errors,
    ).toEqual([{ field: 'name', code: 'repeated_in_file' }]);
    const errors = (row: string[]) => checkRow('person', person, row, seen).errors;
    expect(errors(['Niamh', "O'Brien", '', '01632 960 003'])).toEqual([]);
    expect(errors(['niamh', 'O’Brien ', '', '01632 960 003'])).toEqual([
      { field: 'family_name', code: 'repeated_in_file' },
    ]);
  });

  it('reads a row over the record its reference finds, so it may hold only what changed', () => {
    const mapping = { '1': 'reference', '2': 'phone' } as const;
    const ada = {
      id: 'ada',
      values: { given_name: 'Ada', family_name: 'Q', email: 'ada@example.test', phone: '' },
    };
    const row = ['A-1', '+44 7700 900982'];
    expect(checkRow('person', mapping, row, nothingSeen(), ada)).toEqual({
      cells: { reference: 'A-1', phone: '+44 7700 900982' },
      errors: [],
    });
    expect(checkRow('person', mapping, row).errors.map(({ field }) => field)).toEqual([
      'given_name',
      'family_name',
    ]);
  });

  it('refuses a reference twice, two that find one record, and one for the other kind', () => {
    const mapping = { ...person, '5': 'reference' } as const;
    const row = (reference: string, email: string) => ['Ada', 'Q', email, '', reference];
    const seen = nothingSeen();
    const match = { id: 'ada', values: {} };
    expect(checkRow('person', mapping, row('A-1', 'a@example.test'), seen, match).errors).toEqual(
      [],
    );
    expect(checkRow('person', mapping, row('A-1', 'b@example.test'), seen).errors).toEqual([
      { field: 'reference', code: 'repeated_in_file' },
    ]);
    expect(checkRow('person', mapping, row('A-2', 'c@example.test'), seen, match).errors).toEqual([
      { field: 'reference', code: 'repeated_in_file' },
    ]);
    const other = { id: 'club', values: null };
    expect(checkRow('person', mapping, row('A-3', 'd@example.test'), seen, other).errors).toEqual([
      { field: 'reference', code: 'other_kind' },
    ]);
    expect(
      checkRow('person', mapping, row('not a reference', 'e@example.test'), seen).errors,
    ).toEqual([{ field: 'reference', code: 'not_valid' }]);
  });

  it('treats a short row as missing its later fields', () => {
    expect(checkRow('person', person, ['Ada'], nothingSeen()).errors).toEqual([
      { field: 'family_name', code: 'required' },
    ]);
  });

  it('takes people with no email address, and refuses the same name and phone number twice', () => {
    const seen = nothingSeen();
    const errors = (row: string[]) => checkRow('person', person, row, seen).errors;
    expect(errors(['Edna', 'Moss', '', '01632 960 001'])).toEqual([]);
    expect(errors(['Edna', 'Moss', '', '01632 960 002'])).toEqual([]);
    expect(errors(['edna', 'MOSS', ' ', '01632 960 001'])).toEqual([
      { field: 'family_name', code: 'repeated_in_file' },
    ]);
    const { cells } = checkRow('person', person, ['Edna', 'Moss', '', ''], nothingSeen());
    expect(readStored('person', cells, plainRules)?.party).toMatchObject({
      input: { givenName: 'Edna', familyName: 'Moss', email: null },
    });
  });
});

describe('readStored', () => {
  it('builds records that party accepts, with an identifier as claimed', () => {
    const { cells } = checkRow('person', person, ADA, nothingSeen());
    expect(readStored('person', cells, plainRules)?.party).toEqual({
      kind: 'person',
      input: {
        givenName: 'Ada',
        familyName: 'Quillfeather',
        email: 'ada.quillfeather@example.test',
        phone: '+44 7700 900982',
      },
    });
    const row = [...HOUSE];
    row[5] = 'gb-chc';
    row[6] = '1234567';
    const checked = checkRow('organisation', organisation, row, nothingSeen());
    expect(checked.errors).toEqual([]);
    expect(readStored('organisation', checked.cells, plainRules)?.party).toMatchObject({
      kind: 'organisation',
      input: {
        name: 'Quillfeather Gardens',
        legalForm: 'registered_charity',
        identifiers: [{ scheme: 'GB-CHC', identifier: '1234567' }],
      },
    });
  });
});
