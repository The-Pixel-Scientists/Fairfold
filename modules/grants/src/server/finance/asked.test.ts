// SPDX-License-Identifier: AGPL-3.0-or-later

import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { amountQuestion } from './asked.ts';

const form = (...fields: object[]) =>
  formDefinitionSchema.parse({ sections: [{ id: 's_about', title: 'About', fields }] });
const money = (id: string, label: string, change: object = {}) => ({
  id,
  type: 'currency',
  label,
  ...change,
});
const income = money('f_income', 'What was your total income in your last financial year?');
const cost = money('f_cost', 'What is the total cost of the project?');

describe('finding the question that asks for an amount (#1119)', () => {
  it.each([
    'How much are you asking us for?',
    'How much are you asking for?',
    'How much would you like from us?',
    'How much do you need?',
    'Amount requested',
  ])('knows it by its words: %s', (label) => {
    expect(amountQuestion(form(income, cost, money('f_ask', label)), 'GBP')).toBe('f_ask');
  });

  it('knows it by the table whose total must equal it', () => {
    const table = {
      id: 'f_costs',
      type: 'table',
      label: 'Your costs',
      rowNoun: 'cost',
      columns: [
        { id: 'c_item', type: 'short_text', label: 'Item' },
        { id: 'c_cost', type: 'currency', label: 'Cost', total: true, mustEqual: 'f_grant' },
      ],
    };
    expect(amountQuestion(form(income, money('f_grant', 'Grant'), table), 'GBP')).toBe('f_grant');
  });

  it('gives none where the form has none, has two, or asks in another currency', () => {
    const ask = money('f_ask', 'How much are you asking for?');
    expect(amountQuestion(form(income, cost), 'GBP')).toBeNull();
    expect(
      amountQuestion(
        form(ask, money('f_more', 'How much are you asking us for next year?')),
        'GBP',
      ),
    ).toBeNull();
    expect(amountQuestion(form(ask), 'EUR')).toBeNull();
  });
});
