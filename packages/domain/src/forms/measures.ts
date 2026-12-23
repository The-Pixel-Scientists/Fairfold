// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Questions that ask for the figure of one of the funder's indicators
// (Impact, #397). The form builder makes such a question from the indicator,
// copying its name, unit and limits, and marks it `measures` the indicator.
// When a progress report is sent, each answer goes to Impact as a figure the
// grantee reported, for a person to accept or ask about. The answer stays in
// the form's answers as well, so the form reads the same whatever later
// happens to the indicator.
//
// The engine knows an indicator only by its ids and its unit: the outcomes
// it belongs to are Impact's, which decides what a figure may be.

import { fieldAudiences, type FormField, type Measures, type Question } from './definition.ts';
import type { FormDefinition } from './rules.ts';
import { visibleFields, type Answers } from './visibility.ts';

/** What an indicator measures; Impact's own list. */
export type MeasureUnit = 'count' | 'people' | 'percentage' | 'money' | 'hours' | 'number';

/** An indicator a form can ask for. */
export interface AskableIndicator extends Measures {
  /** The outcomes framework it is in. */
  readonly framework: string;
  readonly name: string;
  readonly unit: MeasureUnit;
  /** What a count or another number counts, in the funder's words; empty for none. */
  readonly unitLabel: string;
}

const hints: Record<MeasureUnit, string> = {
  count: 'Enter a whole number.',
  people: 'Enter the number of people, as a whole number.',
  percentage: 'Enter a percentage from 0 to 100.',
  money: 'Enter an amount in pounds.',
  hours: 'Enter the number of hours.',
  number: 'Enter a number.',
};

/** What the box asks for, naming what is counted where the funder has a word for it. */
const hintOf = ({ unit, unitLabel }: AskableIndicator) =>
  unitLabel === ''
    ? hints[unit]
    : `Enter the number of ${unitLabel}${unit === 'count' ? ', as a whole number' : ''}.`;

/** A new question asking for the indicator's figure. Its id is the caller's, as every id is made by the builder. */
export function questionFromIndicator(indicator: AskableIndicator, id: string): Question {
  const common = {
    id,
    label: indicator.name,
    hint: hintOf(indicator),
    required: false,
    identity: false,
    audiences: [...fieldAudiences],
    classification: 'internal' as const,
    conditions: [],
    measures: { frameworkId: indicator.frameworkId, indicatorId: indicator.indicatorId },
  };
  switch (indicator.unit) {
    case 'money':
      return { ...common, type: 'currency', currency: 'GBP', minMinor: 0 };
    case 'percentage':
      return { ...common, type: 'number', wholeNumber: false, min: 0, max: 100 };
    case 'count':
    case 'people':
      return { ...common, type: 'number', wholeNumber: true, min: 0 };
    case 'hours':
    case 'number':
      return { ...common, type: 'number', wholeNumber: false, min: 0 };
  }
}

/** The question's indicator, where it asks for one. */
export function measuresOf(field: FormField): Measures | undefined {
  return field.type === 'number' || field.type === 'currency' ? field.measures : undefined;
}

/** Whether any question of the form asks for an indicator. */
export const asksForFigures = (definition: FormDefinition): boolean =>
  definition.sections.some(({ fields }) => fields.some((field) => measuresOf(field) !== undefined));

/** One indicator's answer: a number, or an amount of money in minor units. */
export interface MeasuredAnswer extends Measures {
  readonly value: number;
}

/**
 * The figure given for each indicator the form asks for, where its question
 * is shown for these answers and was answered.
 */
export function measuredAnswers(definition: FormDefinition, answers: Answers): MeasuredAnswer[] {
  return visibleFields(definition, answers).flatMap((field) => {
    const measures = measuresOf(field);
    if (measures === undefined) return [];
    const answer = answers[field.id];
    if (typeof answer === 'number') return [{ ...measures, value: answer }];
    return answer !== null &&
      typeof answer === 'object' &&
      'amountMinor' in answer &&
      typeof answer.amountMinor === 'number'
      ? [{ ...measures, value: answer.amountMinor }]
      : [];
  });
}
