// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  asksForFigures,
  measuredAnswers,
  questionFromIndicator,
  type AskableIndicator,
  type MeasureUnit,
} from './measures.ts';
import { formMessages } from './messages.ts';
import { parseDefinition } from './rules.ts';
import { validateAnswers } from './validate.ts';

const FRAMEWORK = '11111111-1111-4111-8111-111111111111';
const indicator = (n: number, unit: MeasureUnit, unitLabel = ''): AskableIndicator => ({
  frameworkId: FRAMEWORK,
  framework: 'Stronger places',
  indicatorId: `22222222-2222-4222-8222-22222222222${String(n)}`,
  name: `Indicator ${String(n)}`,
  unit,
  unitLabel,
  currency: unit === 'money' ? 'GBP' : null,
});

function form(fields: object[]) {
  const parsed = parseDefinition({ sections: [{ id: 's_one', title: 'Figures', fields }] });
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
  return parsed.data;
}

describe('questions that ask for an indicator', () => {
  it.each([
    ['count', 'sessions', 'Enter the number of sessions, as a whole number.', 'number'],
    ['people', '', 'Enter the number of people, as a whole number.', 'number'],
    ['percentage', '', 'Enter a percentage from 0 to 100.', 'number'],
    ['money', '', 'Enter an amount in pounds.', 'currency'],
    ['hours', '', 'Enter the number of hours.', 'number'],
    ['number', 'devices', 'Enter the number of devices.', 'number'],
  ] as const)('asks for %s in its own unit', (unit, label, hint, type) => {
    const question = questionFromIndicator(indicator(1, unit, label), 'f_one');
    expect(question).toMatchObject({ type, hint, label: 'Indicator 1' });
    expect(form([question]).sections[0]?.fields[0]).toEqual(question);
  });

  it('takes only a figure the unit allows', () => {
    const definition = form([
      questionFromIndicator(indicator(1, 'count'), 'f_one'),
      questionFromIndicator(indicator(2, 'percentage'), 'f_two'),
    ]);
    const problems = validateAnswers(definition, { f_one: 1.5, f_two: 101 }, 'submit');
    expect(problems.map(({ field }) => field)).toEqual(['f_one', 'f_two']);
  });

  it('answers each indicator once, from the questions shown and answered', () => {
    const definition = form([
      { id: 'f_ran', type: 'yes_no', label: 'Did it run?' },
      {
        ...questionFromIndicator(indicator(1, 'count'), 'f_one'),
        conditions: [{ field: 'f_ran', equals: true }],
      },
      questionFromIndicator(indicator(2, 'money'), 'f_two'),
      questionFromIndicator(indicator(3, 'hours'), 'f_three'),
      { id: 'f_plain', type: 'number', label: 'A number of no indicator' },
    ]);
    expect(asksForFigures(definition)).toBe(true);
    expect(
      measuredAnswers(definition, {
        f_ran: false,
        f_one: 4,
        f_two: { currency: 'GBP', amountMinor: 125000 },
        f_plain: 9,
      }),
    ).toEqual([
      {
        frameworkId: FRAMEWORK,
        indicatorId: indicator(2, 'money').indicatorId,
        value: 125000,
        currency: 'GBP',
      },
    ]);
    expect(
      measuredAnswers(definition, { f_ran: true, f_one: 0, f_three: 2.5 }).map(
        ({ value }) => value,
      ),
    ).toEqual([0, 2.5]);
    expect(asksForFigures(form([{ id: 'f_plain', type: 'number', label: 'A number' }]))).toBe(
      false,
    );
  });

  it('refuses the same indicator twice, money in another currency, and an indicator on any other type of question', () => {
    const one = questionFromIndicator(indicator(1, 'count'), 'f_one');
    const twice = parseDefinition({
      sections: [{ id: 's_one', title: 'Figures', fields: [one, { ...one, id: 'f_two' }] }],
    });
    expect(twice.error?.issues.map(({ message }) => message)).toEqual([formMessages.measuresTwice]);
    const money = { ...questionFromIndicator(indicator(2, 'money'), 'f_two'), currency: 'EUR' };
    const euros = parseDefinition({
      sections: [{ id: 's_one', title: 'Figures', fields: [money] }],
    });
    expect(euros.error?.issues.map(({ message }) => message)).toEqual([
      formMessages.measuresCurrency,
    ]);
    const inEuros = { ...indicator(2, 'money'), currency: 'EUR' as const };
    expect(form([questionFromIndicator(inEuros, 'f_two')]).sections[0]?.fields[0]).toMatchObject({
      hint: 'Enter an amount in Euro.',
      currency: 'EUR',
    });
    const text = { id: 'f_text', type: 'short_text', label: 'Text' };
    const { measures } = one as { measures?: object };
    expect(
      parseDefinition({
        sections: [{ id: 's_one', title: 'Figures', fields: [{ ...text, measures }] }],
      }).success,
    ).toBe(false);
  });
});
