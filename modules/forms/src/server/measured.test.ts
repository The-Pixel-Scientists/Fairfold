// SPDX-License-Identifier: AGPL-3.0-or-later

import { questionFromIndicator, type AskableIndicator } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { measuredForm } from './measured.ts';

const FRAMEWORK = '00000000-0000-4000-8000-000000000001';
const PEOPLE = '00000000-0000-4000-8000-0000000000a1';
const SAVED = '00000000-0000-4000-8000-0000000000a2';

const people: AskableIndicator = {
  frameworkId: FRAMEWORK,
  indicatorId: PEOPLE,
  framework: 'Our outcomes',
  name: 'People helped',
  unit: 'people',
  unitLabel: '',
  currency: null,
};
const saved: AskableIndicator = {
  ...people,
  indicatorId: SAVED,
  name: 'Saved',
  unit: 'money',
  currency: 'EUR',
};

const form = (...fields: object[]) => ({
  sections: [{ id: 's_one', title: 'About you', fields }],
});

describe('measuredForm', () => {
  it('adds an indicator up across versions, whatever its question was called in each', () => {
    const { asksForAny, addUp } = measuredForm([
      {
        id: 'v1',
        version: 1,
        definition: form({ ...questionFromIndicator(people, 'f_old'), label: 'How many people?' }),
      },
      {
        id: 'v2',
        version: 2,
        definition: form(
          questionFromIndicator(people, 'f_new'),
          questionFromIndicator(saved, 'f_saved'),
        ),
      },
    ]);
    expect(asksForAny).toBe(true);
    expect(
      addUp([
        { formVersionId: 'v1', answers: { f_old: 4 } },
        {
          formVersionId: 'v2',
          answers: { f_new: 3, f_saved: { amountMinor: 1250, currency: 'EUR' } },
        },
        // Nothing answered, and an answer under a question this version does not ask.
        { formVersionId: 'v2', answers: { f_old: 100 } },
      ]),
    ).toEqual([
      {
        frameworkId: FRAMEWORK,
        indicatorId: PEOPLE,
        question: 'People helped',
        answered: 2,
        total: 7,
        currency: null,
      },
      {
        frameworkId: FRAMEWORK,
        indicatorId: SAVED,
        question: 'Saved',
        answered: 1,
        total: 1250,
        currency: 'EUR',
      },
    ]);
  });

  it('leaves out a question staff may not read', () => {
    const { asksForAny } = measuredForm([
      {
        id: 'v1',
        version: 1,
        definition: form({
          ...questionFromIndicator(people, 'f_people'),
          audiences: 'aggregate_only',
          classification: 'special_category',
        }),
      },
    ]);
    expect(asksForAny).toBe(false);
  });

  it('says so when no version asks for an indicator', () => {
    const plain = {
      id: 'f_age',
      type: 'number',
      label: 'How many?',
      required: false,
      wholeNumber: true,
    };
    const { asksForAny, addUp } = measuredForm([{ id: 'v1', version: 1, definition: form(plain) }]);
    expect(asksForAny).toBe(false);
    expect(addUp([{ formVersionId: 'v1', answers: { f_age: 2 } }])).toEqual([]);
  });
});
