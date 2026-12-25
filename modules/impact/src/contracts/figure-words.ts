// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures in the words both apps show them in: the console's impact screens
// and the portal's page where a grantee reports figures, so a figure reads
// the same on both sides.

import {
  currencySign,
  currencyWords,
  editableNumber,
  formatMoney,
  minorDigitsOf,
  numberFormatOf,
  plainNumber,
  type Currency,
} from '@pixel-scientists/domain/platform';

import { figureProblem } from './figures.ts';
import type { IndicatorUnit } from './frameworks.ts';
import type { ResultSource } from './results.ts';

/**
 * What a figure is of: its indicator's unit, the currency for money and, for
 * a count or another number, the funder's word for it.
 */
export interface Measure {
  readonly unit: IndicatorUnit;
  readonly unitLabel: string;
  readonly currency: Currency | null;
}

/** The part a figure's digits depend on. */
type Kept = Pick<Measure, 'unit' | 'currency'>;

/** The currency of an indicator of money, which always has one. */
const currencyIn = ({ currency }: Kept): Currency => currency ?? 'GBP';

/** Where a result came from, in the words both the screens and the export use. */
export const resultSourceWords = {
  manual: 'Our own measurement',
  monitoring_report: "A grantee's report",
  project: 'One of our projects',
  form: 'Answers to one of our forms',
  casework: 'Cases in one of our services',
} as const satisfies Record<ResultSource, string>;

/**
 * What a figure is in, for a column of figures in a file: money by its
 * currency's code, a percentage as %, and a count or another number by the
 * funder's word.
 */
export function unitWord(measure: Measure): string {
  const { unit, unitLabel } = measure;
  switch (unit) {
    case 'money':
      return currencyIn(measure);
    case 'percentage':
      return '%';
    case 'hours':
      return 'hours';
    default:
      return unitLabel === '' ? unit : unitLabel;
  }
}

const numbers = numberFormatOf({ maximumFractionDigits: 2 });

/**
 * A stored figure as people read it: money in its currency, a percentage
 * with its sign, and a count with the funder's own word for it where it has
 * one.
 */
export function formatFigure(measure: Measure, value: number): string {
  const { unit, unitLabel } = measure;
  switch (unit) {
    case 'money':
      return formatMoney({ amountMinor: value, currency: currencyIn(measure) });
    case 'percentage':
      return `${numbers.format(value)}%`;
    case 'hours':
      return `${numbers.format(value)} ${value === 1 ? 'hour' : 'hours'}`;
    default:
      return unitLabel === '' ? numbers.format(value) : `${numbers.format(value)} ${unitLabel}`;
  }
}

/** A figure as it is typed into a box: money in pounds or the like, without a sign or separators. */
export function figureText(measure: Kept, value: number): string {
  if (measure.unit !== 'money') return editableNumber(value);
  return editableNumber(value / 10 ** minorDigitsOf(currencyIn(measure)));
}

export type Figure = { value: number } | { problem: string };

/** What was typed in a box, as a stored figure, or the words about what is wrong with it. */
export function parseFigure(measure: Kept, text: string): Figure {
  const { unit } = measure;
  const currency = currencyIn(measure);
  const places = minorDigitsOf(currency);
  const clean = text.trim() === '' ? '' : (plainNumber(text) ?? 'no');
  const pattern = unit !== 'money' ? /^\d+(\.\d+)?$/ : places === 0 ? /^\d+$/ : /^\d+(\.\d{1,2})?$/;
  if (clean === '') return { problem: 'Enter a figure, such as 120.' };
  if (!pattern.test(clean)) {
    return {
      problem:
        unit === 'money'
          ? `Enter an amount in ${currencyWords(currency)}, ${
              places === 0
                ? 'as a whole number, such as 2500'
                : `with up to 2 decimal places, such as ${editableNumber('2500.50')}`
            }.`
          : 'Enter a figure using digits only, such as 120.',
    };
  }
  const value = unit === 'money' ? Math.round(Number(clean) * 10 ** places) : Number(clean);
  const problem = figureProblem(unit, value);
  return problem === null ? { value } : { problem };
}

/** What a figure's box is called, with its unit where that helps. */
export function figureLabel(name: string, measure: Measure | undefined): string {
  if (measure?.unit === 'money') return `${name} (${currencySign(currencyIn(measure))})`;
  if (measure?.unit === 'percentage') return `${name} (%)`;
  if (measure?.unit === 'hours') return `${name} (hours)`;
  if (measure !== undefined && measure.unitLabel !== '') return `${name} (${measure.unitLabel})`;
  return name;
}
