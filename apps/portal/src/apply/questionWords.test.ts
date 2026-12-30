// SPDX-License-Identifier: AGPL-3.0-or-later

import { formDefinitionSchema, questionsOf } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { answerKind, askedWhen, partsOf, totalsHeld } from './questionWords.ts';

const options = [
  { value: 'a', label: 'Hall' },
  { value: 'b', label: 'Garden' },
  { value: 'c', label: 'Kitchen' },
];

const form = (...fields: object[]) =>
  formDefinitionSchema.parse({
    sections: [
      {
        id: 's_one',
        title: 'One',
        fields: fields.map((field, index) => ({
          id: `f_${String(index)}`,
          label: `Question ${String(index)}`,
          ...field,
        })),
      },
    ],
  });

const kindOf = (field: object) => {
  const [question] = questionsOf(form(field));
  if (question === undefined) throw new Error('The form has no question.');
  return answerKind(question);
};

describe('a question, in words', () => {
  it.each([
    [{ type: 'long_text', maxWords: 1500 }, 'Up to 1,500 words.'],
    [{ type: 'short_text', maxCharacters: 80 }, 'Up to 80 characters.'],
    [{ type: 'long_text' }, 'In your own words.'],
    [{ type: 'number' }, 'A number.'],
    [{ type: 'number', wholeNumber: true, min: 1, max: 50 }, 'A whole number, between 1 and 50.'],
    [{ type: 'currency', currency: 'EUR' }, 'An amount in Euro.'],
    [
      { type: 'currency', minMinor: 500_000, maxMinor: 2_500_000 },
      'An amount in pounds, between £5,000 and £25,000.',
    ],
    [{ type: 'date' }, 'A date.'],
    [
      { type: 'date', earliest: '2027-04-01', latest: '2028-03-31' },
      'A date from 1 April 2027 to 31 March 2028.',
    ],
    [{ type: 'date', earliest: '2027-04-01' }, 'A date, 1 April 2027 or later.'],
    [{ type: 'date', latest: '2028-03-31' }, 'A date, 31 March 2028 or earlier.'],
    [{ type: 'yes_no' }, 'Yes or no.'],
    [{ type: 'dropdown', options }, 'Choose one:'],
    [{ type: 'multiple_choice', options }, 'Choose all that apply:'],
    [{ type: 'multiple_choice', options, maxSelections: 2 }, 'Choose up to 2:'],
    [{ type: 'multiple_choice', options, minSelections: 2 }, 'Choose at least 2:'],
    [{ type: 'multiple_choice', options, minSelections: 3 }, 'Choose all of these:'],
    [{ type: 'multiple_choice', options, minSelections: 1, maxSelections: 2 }, 'Choose up to 2:'],
    [
      { type: 'file', allowedTypes: ['application/pdf'], maxBytes: 5 * 1024 * 1024, maxFiles: 3 },
      'Up to 3 files: PDF, up to 5 MB each.',
    ],
  ])('says what kind of answer it takes: %j', (field, words) => {
    expect(kindOf(field)).toBe(words);
  });

  it('lists what there is to choose from, and the columns of a table', () => {
    const [choice, table, text] = questionsOf(
      form(
        { type: 'dropdown', options },
        {
          type: 'table',
          rowNoun: 'cost',
          columns: [
            { id: 'c_item', type: 'short_text', label: 'Item' },
            { id: 'c_cost', type: 'currency', label: 'Cost' },
          ],
        },
        { type: 'short_text' },
      ),
    );
    if (!choice || !table || !text) throw new Error('A question is missing.');
    expect(partsOf(choice)).toEqual(['Hall', 'Garden', 'Kitchen']);
    expect(answerKind(table)).toBe('A table, with a row for each cost:');
    expect(partsOf(table)).toEqual(['Item', 'Cost']);
    expect(partsOf(text)).toEqual([]);
  });

  it('says which answer a total must equal', () => {
    const definition = form(
      {
        type: 'table',
        rowNoun: 'cost',
        columns: [{ id: 'c_cost', type: 'currency', label: 'Cost', total: true, mustEqual: 'f_1' }],
      },
      { type: 'currency', label: 'How much do you ask for?' },
    );
    const [table, asked] = questionsOf(definition);
    if (!table || !asked) throw new Error('A question is missing.');
    expect(totalsHeld(definition, table)).toEqual([
      'The total of “Cost” must equal your answer to “How much do you ask for?”.',
    ]);
    expect(totalsHeld(definition, asked)).toEqual([]);
  });

  it('says when only some people are asked', () => {
    const definition = form(
      { type: 'yes_no', label: 'Do you have a hall?' },
      { type: 'multiple_choice', label: 'What is in it?', options },
      {
        type: 'short_text',
        conditions: [
          { field: 'f_0', equals: true },
          { field: 'f_1', includes: 'c' },
        ],
      },
    );
    const [, , last] = questionsOf(definition);
    expect(askedWhen(definition, last?.conditions ?? [])).toBe(
      'Only if you answer “Yes” to “Do you have a hall?”, and you answer “Kitchen” to “What is in it?”.',
    );
    expect(askedWhen(definition, [])).toBeNull();
  });
});
