// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { customFieldSchema, type CustomField } from '../platform/fields.ts';
import { parseDefinition } from './rules.ts';
import { askableFields, questionFromField, savedValues } from './saves.ts';

const fields: CustomField[] = [
  {
    key: 'region',
    label: 'Region',
    type: 'choice',
    records: ['organisation', 'grant'],
    classification: 'internal',
    options: [
      { key: 'north', label: 'North' },
      { key: 'south', label: 'South' },
    ],
  },
  {
    key: 'match',
    label: 'Match funding',
    type: 'money',
    records: ['grant'],
    classification: 'internal',
  },
  {
    key: 'pronouns',
    label: 'Pronouns',
    type: 'text',
    records: ['person'],
    classification: 'personal',
  },
].map((input) => customFieldSchema.parse(input));

const byKey = (key: string) => fields.find((item) => item.key === key) as CustomField;

/** A form of the questions made from these fields, one section. */
function form(questions: object[]) {
  const result = parseDefinition({
    sections: [{ id: 's_about', title: 'About you', fields: questions }],
  });
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
}

describe('askableFields', () => {
  it('offers each field once per record the form can save to', () => {
    const offered = askableFields(fields, ['organisation', 'grant']).map(
      ({ field, record }) => `${record}:${field.key}`,
    );
    expect(offered).toEqual(['organisation:region', 'grant:region', 'grant:match']);
  });
});

describe('questionFromField', () => {
  it('asks a field with the question that suits it, linked back to the field', () => {
    expect(questionFromField(byKey('region'), 'grant', 'f_region', 'GBP')).toMatchObject({
      type: 'single_choice',
      options: [
        { value: 'north', label: 'North' },
        { value: 'south', label: 'South' },
      ],
      savesTo: { record: 'grant', key: 'region' },
      classification: 'internal',
    });
    expect(questionFromField(byKey('match'), 'grant', 'f_match', 'GBP')).toMatchObject({
      type: 'currency',
      currency: 'GBP',
    });
    expect(questionFromField(byKey('pronouns'), 'person', 'f_pronouns', 'GBP')).toMatchObject({
      type: 'short_text',
      classification: 'personal',
    });
  });
});

describe('savedValues', () => {
  const definition = form([
    questionFromField(byKey('region'), 'organisation', 'f_region', 'GBP'),
    questionFromField(byKey('match'), 'grant', 'f_match', 'GBP'),
    questionFromField(byKey('pronouns'), 'person', 'f_pronouns', 'GBP'),
  ]);

  it('saves each answered field to its record, money by its pence', () => {
    expect(
      savedValues(
        definition,
        {
          f_region: 'south',
          f_match: { amountMinor: 250000, currency: 'GBP' },
          f_pronouns: ' they ',
        },
        fields,
        'GBP',
      ),
    ).toEqual({
      organisation: { region: 'south' },
      grant: { match: 250000 },
      person: { pronouns: 'they' },
    });
  });

  it('skips a blank answer, one that no longer suits the field, and a removed field', () => {
    expect(
      savedValues(definition, { f_region: 'east', f_pronouns: '  ' }, fields.slice(1), 'GBP'),
    ).toEqual({ organisation: {}, grant: {}, person: {} });
  });

  it("leaves out an amount that is not in the funder's own currency", () => {
    const inEuros = form([questionFromField(byKey('match'), 'grant', 'f_match', 'EUR')]);
    const answers = { f_match: { amountMinor: 250000, currency: 'EUR' } };
    expect(savedValues(inEuros, answers, fields, 'EUR').grant).toEqual({ match: 250000 });
    expect(savedValues(inEuros, answers, fields, 'GBP').grant).toEqual({});
  });
});
