// SPDX-License-Identifier: AGPL-3.0-or-later

import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { answerTo, comparedQuestions } from './progress.ts';

const field = (id: string, type: string, label: string, more: object = {}) => ({
  id,
  type,
  label,
  required: false,
  audiences: ['applicant', 'staff'],
  identity: false,
  classification: 'internal',
  ...more,
});

const options = [
  { value: 'yes', label: 'Yes, on track' },
  { value: 'no', label: 'No, behind' },
];

const form = formDefinitionSchema.parse({
  sections: [
    {
      id: 's_one',
      title: 'Your report',
      fields: [
        field('f_track', 'single_choice', 'Is it on track?', { options }),
        field('f_groups', 'multiple_choice', 'Who took part?', { options }),
        field('f_people', 'number', 'How many people?'),
        field('f_spent', 'currency', 'What was spent?', { currency: 'GBP' }),
        field('f_on', 'date', 'When did it open?'),
        field('f_words', 'long_text', 'Tell us more'),
        field('f_own', 'number', 'For you alone', { audiences: ['applicant'] }),
      ],
    },
  ],
});

const answers = {
  f_track: 'no',
  f_groups: ['yes', 'no'],
  f_people: 40,
  f_spent: { amountMinor: 1050, currency: 'GBP' },
  f_on: '2027-02-01',
  f_words: 'Synthetic words',
  f_own: 3,
};

describe('one answer from a report', () => {
  it('is offered for answers that compare, and that staff may see', () => {
    expect(comparedQuestions(form).map(({ id }) => id)).toEqual([
      'f_track',
      'f_groups',
      'f_people',
      'f_spent',
      'f_on',
    ]);
  });

  it('is in the words of the form', () => {
    const to = (question: string) => answerTo(form, answers, question);
    expect(to('Is it on track?')).toEqual({ kind: 'chosen', words: ['No, behind'] });
    expect(to('Who took part?')).toEqual({
      kind: 'chosen',
      words: ['Yes, on track', 'No, behind'],
    });
    expect(to('How many people?')).toEqual({ kind: 'number', number: 40 });
    expect(to('What was spent?')).toEqual({ kind: 'amount', amountMinor: 1050, currency: 'GBP' });
    expect(to('When did it open?')).toEqual({ kind: 'date', on: '2027-02-01' });
  });

  it('is nothing for a question not asked, not answered, not offered or answered with something else', () => {
    expect(answerTo(form, answers, 'Another question')).toBeNull();
    expect(answerTo(form, {}, 'Is it on track?')).toBeNull();
    expect(answerTo(form, answers, 'Tell us more')).toBeNull();
    expect(answerTo(form, answers, 'For you alone')).toBeNull();
    expect(answerTo(form, { f_people: 'forty' }, 'How many people?')).toBeNull();
  });
});
