// SPDX-License-Identifier: AGPL-3.0-or-later

import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { answersThatLeave, answerText } from './forms-warehouse.ts';

const question = (id: string, type: string, classification: string, change = {}) => ({
  id,
  type,
  label: `Question ${id}`,
  classification,
  ...change,
});

const definition = formDefinitionSchema.parse({
  sections: [
    {
      id: 's_all',
      title: 'Every level',
      fields: [
        question('f_title', 'short_text', 'public'),
        question('f_ready', 'yes_no', 'internal'),
        question('f_items', 'multiple_choice', 'internal', {
          options: [
            { value: 'chairs', label: 'Chairs' },
            { value: 'tables', label: 'Tables' },
          ],
        }),
        question('f_blank', 'short_text', 'internal'),
        question('f_email', 'email', 'personal'),
        question('f_group', 'yes_no', 'special_category', { audiences: 'aggregate_only' }),
      ],
    },
  ],
});

describe('answersThatLeave', () => {
  it('keeps answers to public and internal questions, in question order, and nothing else', () => {
    const answers = answersThatLeave(definition, {
      f_group: true,
      f_email: 'someone@example.org',
      f_items: ['chairs', 'tables'],
      f_ready: false,
      f_title: 'Community hall',
      f_blank: '  ',
      f_unknown: 'not a question',
    });

    expect(answers).toEqual([
      {
        fieldId: 'f_title',
        question: 'Question f_title',
        classification: 'public',
        value: 'Community hall',
      },
      {
        fieldId: 'f_ready',
        question: 'Question f_ready',
        classification: 'internal',
        value: 'false',
      },
      {
        fieldId: 'f_items',
        question: 'Question f_items',
        classification: 'internal',
        value: '["chairs","tables"]',
      },
    ]);
  });
});

describe('answerText', () => {
  it('writes text as given, numbers and yes/no as text, and the rest as JSON', () => {
    expect(answerText('Hall')).toBe('Hall');
    expect(answerText(12.5)).toBe('12.5');
    expect(answerText(true)).toBe('true');
    expect(answerText({ amountMinor: 100, currency: 'GBP' })).toBe(
      '{"amountMinor":100,"currency":"GBP"}',
    );
  });
});
