// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  customFieldSchema,
  customValueProblem,
  customValueWords,
  mergeCustomValues,
  type CustomField,
} from './fields.ts';

const field = (input: Partial<CustomField> & Pick<CustomField, 'type'>): CustomField =>
  customFieldSchema.parse({
    key: 'thing',
    label: 'Thing',
    records: ['grant'],
    classification: 'internal',
    ...input,
  });

const options = [
  { key: 'north', label: 'North' },
  { key: 'south', label: 'South' },
];

describe('customFieldSchema', () => {
  it('keeps a field on people to people alone, as personal data', () => {
    const refused = (input: object) =>
      customFieldSchema.safeParse({ key: 'pronouns', label: 'Pronouns', type: 'text', ...input })
        .success;
    expect(refused({ records: ['person'], classification: 'personal' })).toBe(true);
    expect(refused({ records: ['person', 'grant'], classification: 'personal' })).toBe(false);
    expect(refused({ records: ['person'], classification: 'internal' })).toBe(false);
    expect(refused({ records: ['grant'], classification: 'personal' })).toBe(false);
  });

  it('gives every list kind at least two choices, and other kinds none', () => {
    for (const type of ['choice', 'select', 'multi_choice'] as const) {
      expect(
        customFieldSchema.safeParse({
          key: 'a_list',
          label: 'A',
          type,
          records: ['grant'],
          classification: 'internal',
          options,
        }).success,
      ).toBe(true);
      expect(
        customFieldSchema.safeParse({
          key: 'a_list',
          label: 'A',
          type,
          records: ['grant'],
          classification: 'internal',
          options: options.slice(0, 1),
        }).success,
      ).toBe(false);
    }
    expect(
      customFieldSchema.safeParse({
        key: 'a_text',
        label: 'A',
        type: 'long_text',
        records: ['grant'],
        classification: 'internal',
        options,
      }).success,
    ).toBe(false);
  });
});

describe('customValueProblem', () => {
  it('takes a value that suits each kind of field and refuses one that does not', () => {
    const cases: [CustomField, unknown, unknown][] = [
      [field({ type: 'text' }), 'Words', ''],
      [field({ type: 'long_text' }), 'Line one\nLine two', 'x'.repeat(2001)],
      [field({ type: 'number' }), 4.5, '4'],
      [field({ type: 'money' }), 120050, 12.5],
      [field({ type: 'date' }), '2027-01-08', '2027-02-30x'],
      [field({ type: 'yes_no' }), false, 'no'],
      [field({ type: 'choice', options }), 'north', 'east'],
      [field({ type: 'select', options }), 'south', ['south']],
      [field({ type: 'multi_choice', options }), ['north', 'south'], ['west']],
      [field({ type: 'email' }), 'grants@example.org', 'not an address'],
      [field({ type: 'url' }), 'https://example.org/report', 'example.org'],
      [field({ type: 'phone' }), '+44 161 496 0000', 'call me'],
    ];
    for (const [defined, good, bad] of cases) {
      expect(customValueProblem(defined, good as never), defined.type).toBeNull();
      expect(customValueProblem(defined, bad as never), defined.type).not.toBeNull();
    }
  });

  it('clears a field with null whatever its kind', () => {
    expect(customValueProblem(field({ type: 'money' }), null)).toBeNull();
  });
});

describe('mergeCustomValues and customValueWords', () => {
  const fields = [
    field({ key: 'region', type: 'select', options }),
    field({ key: 'areas', type: 'multi_choice', options }),
    field({ key: 'match', type: 'money' }),
  ];

  it('drops an emptied list, and refuses a field not on the record', () => {
    expect(
      mergeCustomValues(fields, 'grant', { areas: ['north'], match: 5 }, { areas: [] }),
    ).toEqual({
      match: 5,
    });
    expect(() => mergeCustomValues(fields, 'organisation', {}, { region: 'north' })).toThrow(
      'There is no field region on this record',
    );
  });

  it('shows choices by their labels and money in pounds', () => {
    expect(customValueWords(fields[0] as CustomField, 'north')).toBe('North');
    expect(customValueWords(fields[1] as CustomField, ['north', 'south'])).toBe('North, South');
    expect(customValueWords(fields[2] as CustomField, 120050)).toBe('£1,200.50');
  });

  it("shows money in the funder's base currency when it is not pounds (#238)", () => {
    expect(customValueWords(fields[2] as CustomField, 120050, 'EUR')).toBe('€1,200.50');
    expect(customValueWords(fields[2] as CustomField, 1200, 'JPY')).toBe('JP¥1,200');
  });
});
