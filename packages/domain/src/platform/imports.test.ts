// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { CustomField } from './fields.ts';
import {
  headingAt,
  importMatchingInputSchema,
  importSourceInputSchema,
  meaningOf,
  meaningOfBlank,
  readNumber,
  readOwnField,
  readYesNo,
} from './imports.ts';

const choices = [
  { field: 'legal_form', value: 'Reg. charity', means: 'registered_charity' },
  { field: 'legal_form', value: '', means: 'other' },
  { field: 'own.region', value: 'Seaside', means: 'coast' },
];

describe('what a file’s words mean', () => {
  it('goes by the matching, whatever the case, and leaves other words alone', () => {
    expect(meaningOf(choices, 'legal_form', ' reg. CHARITY ')).toBe('registered_charity');
    expect(meaningOf(choices, 'legal_form', 'Guild')).toBe('Guild');
    expect(meaningOf(choices, 'country_code', 'Seaside')).toBe('Seaside');
  });

  it('says what a blank stands for only where someone has said', () => {
    expect(meaningOfBlank(choices, 'legal_form')).toBe('other');
    expect(meaningOfBlank(choices, 'own.region')).toBeUndefined();
  });

  it('finds a heading in any case', () => {
    expect(headingAt(['Account no', 'Town '], 'town')).toBe(1);
    expect(headingAt(['Account no'], 'Postcode')).toBe(-1);
  });
});

describe('reading a cell', () => {
  it('takes a number with thousands separators and refuses a decimal comma', () => {
    expect(readNumber('1,250')).toBe(1250);
    expect(readNumber('-3.5')).toBe(-3.5);
    expect(readNumber('1 200,00')).toBeNull();
    expect(readNumber('12,5')).toBeNull();
  });

  it('takes yes and no as other systems write them', () => {
    expect(['Yes', 'TRUE', '1'].map(readYesNo)).toEqual([true, true, true]);
    expect(['no', 'F', '0'].map(readYesNo)).toEqual([false, false, false]);
    expect(readYesNo('perhaps')).toBeNull();
  });

  const field = (type: CustomField['type']): CustomField => ({
    key: 'region',
    label: 'Region',
    type,
    help: '',
    records: ['organisation'],
    classification: 'internal',
    options:
      type === 'choice' || type === 'multi_choice'
        ? [
            { key: 'coast', label: 'Coast' },
            { key: 'hills', label: 'The hills' },
          ]
        : [],
  });
  const reading = { as: 'own.region', choices, dates: 'day_first', currency: 'GBP' } as const;

  it('reads one of the funder’s own fields as its kind', () => {
    expect(readOwnField(field('choice'), 'seaside', reading)).toBe('coast');
    expect(readOwnField(field('choice'), 'The Hills', reading)).toBe('hills');
    expect(readOwnField(field('choice'), 'Moon', reading)).toBeUndefined();
    expect(readOwnField(field('multi_choice'), 'Coast; the hills;coast', reading)).toEqual([
      'coast',
      'hills',
    ]);
    expect(readOwnField(field('multi_choice'), 'Coast;Moon', reading)).toBeUndefined();
    expect(readOwnField(field('money'), '£0.50', reading)).toBe(50);
    expect(readOwnField(field('date'), '03/04/2020', reading)).toBe('2020-04-03');
    expect(readOwnField(field('yes_no'), 'n', reading)).toBe(false);
  });
});

describe('names', () => {
  it('are trimmed, and refused when blank, too long or holding hidden characters', () => {
    expect(importSourceInputSchema.parse({ name: ' Old grants database ' }).name).toBe(
      'Old grants database',
    );
    for (const name of [' ', 'a'.repeat(61), 'Old\u202egrants']) {
      expect(importSourceInputSchema.safeParse({ name }).success).toBe(false);
    }
  });

  it('a matching holds headings and words, and nothing it was not asked for', () => {
    const matching = {
      name: 'Accounts export',
      sourceId: null,
      kind: 'organisations',
      columns: [{ field: 'name', heading: 'Account name' }],
      choices,
      dates: 'day_first',
    };
    expect(importMatchingInputSchema.safeParse(matching).success).toBe(true);
    expect(importMatchingInputSchema.safeParse({ ...matching, rows: [] }).success).toBe(false);
    expect(importMatchingInputSchema.safeParse({ ...matching, columns: [] }).success).toBe(false);
  });
});
