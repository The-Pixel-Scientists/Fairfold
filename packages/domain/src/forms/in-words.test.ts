// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { fieldSchema, type Question } from './definition.ts';
import { answerWords, answerWordsSchema } from './in-words.ts';

const question = (field: Record<string, unknown>): Question => {
  const read = fieldSchema.parse({ id: 'f_one', label: 'A question', ...field });
  if (read.type === 'content') throw new Error('Not a question.');
  return read;
};

const options = [
  { value: 'yes_often', label: 'Yes, often' },
  { value: 'no', label: 'No' },
];
const amount = { amountMinor: 420000, currency: 'GBP' };

describe('answerWords', () => {
  it.each([
    ['one choice by its words', { type: 'single_choice', options }, 'yes_often', 'Yes, often'],
    ['each choice by its words', { type: 'multiple_choice', options }, ['no'], ['No']],
    ['a choice the form no longer lists', { type: 'dropdown', options }, 'maybe', 'maybe'],
    ['text as it was written', { type: 'short_text' }, 'no', 'no'],
    ['a number, a date and an amount as they are', { type: 'currency' }, amount, amount],
    ['yes or no', { type: 'yes_no' }, false, false],
    ['how many files, and not their ids', { type: 'file' }, ['a', 'b'], '2 files'],
    ['no answer', { type: 'short_text' }, null, null],
    [
      'an address in one line, its country by name',
      { type: 'address' },
      { line1: '1 High Street', line2: '', town: 'Lyon', postcode: '69001', country: 'FR' },
      '1 High Street, Lyon, 69001, France',
    ],
  ])('gives %s', (_, field, value, words) => {
    const shown = answerWords(question(field), value);
    expect(shown).toEqual(words);
    expect(answerWordsSchema.safeParse(shown).success).toBe(true);
  });

  it('gives a table under its headings, a missing cell empty and a choice by its words', () => {
    const field = question({
      type: 'table',
      rowNoun: 'cost',
      columns: [
        { id: 'c_item', label: 'Item', type: 'short_text' },
        { id: 'c_kind', label: 'Often?', type: 'dropdown', options },
        { id: 'c_cost', label: 'Cost', type: 'currency' },
      ],
    });
    expect(
      answerWords(field, [
        { c_item: 'no', c_kind: 'no', c_cost: amount },
        { c_item: 'Paint', c_cost: null },
      ]),
    ).toEqual({
      columns: ['Item', 'Often?', 'Cost'],
      rows: [
        ['no', 'No', amount],
        ['Paint', null, null],
      ],
    });
  });
});
