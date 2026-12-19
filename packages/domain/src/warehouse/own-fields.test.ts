// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { CustomField } from '../platform/fields.ts';
import { codedOwnFields, ownFieldRows } from './own-fields.ts';

const field = (change: Partial<CustomField>): CustomField => ({
  key: 'region',
  label: 'Region',
  help: '',
  type: 'choice',
  records: ['organisation'],
  classification: 'internal',
  options: [
    { key: 'coast', label: 'Coast' },
    { key: 'inland', label: 'Inland' },
  ],
  ...change,
});

const region = field({});
const themes = field({
  key: 'themes',
  label: 'Themes',
  type: 'multi_choice',
  records: ['organisation', 'grant'],
  options: [
    { key: 'arts', label: 'Arts' },
    { key: 'health', label: 'Health' },
    { key: 'sport', label: 'Sport' },
  ],
});
const faith = field({ key: 'faith_based', label: 'Faith based', type: 'yes_no', options: [] });
const notes = field({ key: 'notes', label: 'Notes', type: 'long_text', options: [] });
const age = field({
  key: 'age_band',
  label: 'Age band',
  type: 'select',
  records: ['person'],
  classification: 'personal',
});

describe('the funder’s own fields in the warehouse', () => {
  it('takes only coded fields on the record asked for, never text or people', () => {
    const all = [region, themes, faith, notes, age];
    expect(codedOwnFields(all, 'organisation').map(({ key }) => key)).toEqual([
      'region',
      'themes',
      'faith_based',
    ]);
    expect(codedOwnFields(all, 'grant').map(({ key }) => key)).toEqual(['themes']);
  });

  it('gives a row for each choice held, keyed by record, field and choice, with the words now', () => {
    const rows = ownFieldRows('o1', [region, themes, faith], {
      region: 'coast',
      themes: ['sport', 'arts'],
      faith_based: false,
      notes: 'Not read',
    });
    expect(rows).toEqual([
      {
        id: 'o1:region:coast',
        field: 'region',
        field_label: 'Region',
        value: 'coast',
        value_label: 'Coast',
      },
      {
        id: 'o1:themes:arts',
        field: 'themes',
        field_label: 'Themes',
        value: 'arts',
        value_label: 'Arts',
      },
      {
        id: 'o1:themes:sport',
        field: 'themes',
        field_label: 'Themes',
        value: 'sport',
        value_label: 'Sport',
      },
      {
        id: 'o1:faith_based:no',
        field: 'faith_based',
        field_label: 'Faith based',
        value: 'no',
        value_label: 'No',
      },
    ]);
  });

  it('leaves out a choice the field no longer offers, and anything stored that is not a value', () => {
    expect(
      ownFieldRows('o1', [region, faith], { region: 'mountains', faith_based: 'yes' }),
    ).toEqual([]);
    expect(ownFieldRows('o1', [region], null)).toEqual([]);
    expect(ownFieldRows('o1', [region], ['coast'])).toEqual([]);
  });
});
