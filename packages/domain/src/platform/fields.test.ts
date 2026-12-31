// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  cleanCustomText,
  customFieldSchema,
  customValueProblem,
  customValueWords,
  mergeCustomValues,
  offeredOptions,
  shownCustomValues,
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

  it('keeps a value whose choice has gone when a save clears it unseen (#1153)', () => {
    const stored = { region: 'coast', areas: ['north'], match: 5 };
    expect(mergeCustomValues(fields, 'grant', stored, { region: null, match: null })).toEqual({
      region: 'coast',
      areas: ['north'],
    });
    expect(mergeCustomValues(fields, 'grant', stored, { region: 'south' }).region).toBe('south');
  });

  it('shows and keeps a choice no longer offered, and offers it only where it is (#1153)', () => {
    const coast = { key: 'coast', label: 'Coast', retired: true as const };
    const region = field({ key: 'region', type: 'select', options: [...options, coast] });
    expect(shownCustomValues([region], 'grant', { region: 'coast' })).toEqual({ region: 'coast' });
    expect(customValueWords(region, 'coast')).toBe('Coast');
    expect(offeredOptions(region)).toEqual(options);
    expect(offeredOptions(region, ['coast'])).toEqual([...options, coast]);
    const few = { ...region, options: [options[0], coast] };
    expect(customFieldSchema.safeParse(few).success).toBe(false);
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

describe('cleanCustomText and typed words on the way in', () => {
  const fields = [
    field({ key: 'motto', type: 'text' }),
    field({ key: 'story', type: 'long_text' }),
    field({ key: 'phone', type: 'phone' }),
    field({ key: 'region', type: 'select', options }),
  ];

  it('takes out control characters and text direction marks, and composes accents', () => {
    expect(
      cleanCustomText('Caf\u0065\u0301\u0000 \u202Eopen\u202C\u2066 daily\u2069', 'text'),
    ).toBe('Café open daily');
  });

  it('keeps line breaks in long text alone, as \\n, and makes tabs spaces', () => {
    expect(cleanCustomText('One\r\nTwo\rThree\u2028Four\tfive', 'long_text')).toBe(
      'One\nTwo\nThree\nFour five',
    );
    expect(cleanCustomText('One\r\nTwo\n\nThree', 'text')).toBe('One Two Three');
  });

  it('keeps what a person meant, such as a joiner in an emoji or a leading plus on a phone number', () => {
    expect(cleanCustomText('Family 👨\u200D👩\u200D👧', 'text')).toBe('Family 👨\u200D👩\u200D👧');
    expect(cleanCustomText('+44 161 496 0000', 'phone')).toBe('+44 161 496 0000');
  });

  it('stores typed words cleaned, and checks what is left', () => {
    expect(
      mergeCustomValues(
        fields,
        'grant',
        {},
        {
          motto: ' Grow\u0007 together\n',
          story: 'Line one\r\nLine two',
          phone: '\u200E0161 496 0000',
        },
      ),
    ).toEqual({ motto: 'Grow together', story: 'Line one\nLine two', phone: '0161 496 0000' });
    expect(() => mergeCustomValues(fields, 'grant', {}, { motto: '\u0000\u202E ' })).toThrow(
      'must be text',
    );
  });

  it('leaves a choice key as it is', () => {
    expect(mergeCustomValues(fields, 'grant', {}, { region: 'north' })).toEqual({
      region: 'north',
    });
  });
});
