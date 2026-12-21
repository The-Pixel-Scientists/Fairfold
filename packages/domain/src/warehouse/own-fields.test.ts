// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { CustomField } from '../platform/fields.ts';
import { ownFieldRows, warehouseOwnFields, type OwnFieldRow } from './own-fields.ts';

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

const untyped = { value_number: null, value_minor: null, currency: null, value_date: null };
const choiceRow = (
  id: string,
  key: string,
  label: string,
  type: string,
  value: string,
  words: string,
): OwnFieldRow => ({
  id,
  field: key,
  field_label: label,
  field_type: type,
  value,
  value_label: words,
  ...untyped,
});

const count = field({ key: 'volunteers', label: 'Volunteers', type: 'number', options: [] });
const budget = field({ key: 'budget', label: 'Budget', type: 'money', options: [] });
const founded = field({ key: 'founded', label: 'Founded', type: 'date', options: [] });
const site = field({ key: 'site', label: 'Website', type: 'url', options: [] });

describe('the funder’s own fields in the warehouse', () => {
  it('takes every type on the record asked for, but never a personal field or a field on people', () => {
    const all = [region, themes, faith, notes, count, age];
    expect(warehouseOwnFields(all, 'organisation').map(({ key }) => key)).toEqual([
      'region',
      'themes',
      'faith_based',
      'notes',
      'volunteers',
    ]);
    expect(warehouseOwnFields(all, 'grant').map(({ key }) => key)).toEqual(['themes']);
    expect(warehouseOwnFields([field({ classification: 'personal' })], 'organisation')).toEqual([]);
  });

  it('gives a row for each choice held, keyed by record, field and choice, with the words now', () => {
    const rows = ownFieldRows('o1', [region, themes, faith], {
      region: 'coast',
      themes: ['sport', 'arts'],
      faith_based: false,
      notes: 'Not read: not a field asked for',
    });
    expect(rows).toEqual([
      choiceRow('o1:region:coast', 'region', 'Region', 'choice', 'coast', 'Coast'),
      choiceRow('o1:themes:arts', 'themes', 'Themes', 'multi_choice', 'arts', 'Arts'),
      choiceRow('o1:themes:sport', 'themes', 'Themes', 'multi_choice', 'sport', 'Sport'),
      choiceRow('o1:faith_based:no', 'faith_based', 'Faith based', 'yes_no', 'no', 'No'),
    ]);
  });

  it('gives one row for a field of any other type, keyed by record and field, typed where it can be', () => {
    const rows = ownFieldRows(
      'o1',
      [notes, count, budget, founded, site],
      {
        notes: 'Meets on Tuesdays.\nOpen to all.',
        volunteers: 12.5,
        budget: 120050,
        founded: '1998-04-01',
        site: 'https://example.org',
      },
      'EUR',
    );
    expect(rows).toEqual([
      choiceRow(
        'o1:notes',
        'notes',
        'Notes',
        'long_text',
        'Meets on Tuesdays.\nOpen to all.',
        'Meets on Tuesdays.\nOpen to all.',
      ),
      {
        ...choiceRow('o1:volunteers', 'volunteers', 'Volunteers', 'number', '12.5', '12.5'),
        value_number: 12.5,
      },
      {
        ...choiceRow('o1:budget', 'budget', 'Budget', 'money', '120050', '€1,200.50'),
        value_minor: 120050,
        currency: 'EUR',
      },
      {
        ...choiceRow('o1:founded', 'founded', 'Founded', 'date', '1998-04-01', '1998-04-01'),
        value_date: '1998-04-01',
      },
      choiceRow('o1:site', 'site', 'Website', 'url', 'https://example.org', 'https://example.org'),
    ]);
  });

  it('cleans typed words kept before cleaning began, and cuts them to the longest a field holds', () => {
    const [cleaned] = ownFieldRows(
      'o1',
      [field({ key: 'motto', label: 'Motto', type: 'text', options: [] })],
      {
        motto: ' Grow\u202Ehtron\u202C\u0007 together\n ',
      },
    );
    expect(cleaned?.value).toBe('Growhtron together');
    const [long] = ownFieldRows('o1', [notes], { notes: 'a'.repeat(2500) });
    expect(long?.value).toHaveLength(2000);
    expect(ownFieldRows('o1', [notes], { notes: '\u200E\u0000 ' })).toEqual([]);
  });

  it('leaves a number too large for every warehouse out of the typed column but keeps it in words', () => {
    const [row] = ownFieldRows('o1', [count], { volunteers: 1e20 });
    expect(row?.value).toBe('100000000000000000000');
    expect(row?.value_number).toBeNull();
  });

  it('leaves out a choice the field no longer offers, and anything stored that is not a value', () => {
    expect(
      ownFieldRows('o1', [region, faith], { region: 'mountains', faith_based: 'yes' }),
    ).toEqual([]);
    expect(
      ownFieldRows('o1', [count, budget, founded], {
        volunteers: '3',
        budget: 1.5,
        founded: 'soon',
      }),
    ).toEqual([]);
    expect(ownFieldRows('o1', [region], null)).toEqual([]);
    expect(ownFieldRows('o1', [region], ['coast'])).toEqual([]);
  });
});
