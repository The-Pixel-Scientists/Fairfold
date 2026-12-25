// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures in the words both apps show them in: the console's impact screens
// and the portal's page where a grantee reports figures, so a figure reads
// the same on both sides.

import {
  editableNumber,
  plainNumber,
  numberFormatOf,
  formatMoney,
} from '@pixel-scientists/domain/platform';

import { figureProblem } from './figures.ts';
import type { IndicatorUnit } from './frameworks.ts';
import type { ResultSource } from './results.ts';

/** What a figure is of: its indicator's unit and, for a count or another number, the funder's word for it. */
export interface Measure {
  readonly unit: IndicatorUnit;
  readonly unitLabel: string;
}

/** Where a result came from, in the words both the screens and the export use. */
export const resultSourceWords = {
  manual: 'Our own measurement',
  monitoring_report: "A grantee's report",
  project: 'One of our projects',
  form: 'Answers to one of our forms',
  casework: 'Cases in one of our services',
} as const satisfies Record<ResultSource, string>;

/**
 * What a figure is in, for a column of figures in a file: money in pounds as
 * GBP, a percentage as %, and a count or another number by the funder's word.
 */
export function unitWord({ unit, unitLabel }: Measure): string {
  switch (unit) {
    case 'money':
      return 'GBP';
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
 * A stored figure as people read it: money in pounds, a percentage with its
 * sign, and a count with the funder's own word for it where it has one.
 */
export function formatFigure({ unit, unitLabel }: Measure, value: number): string {
  switch (unit) {
    case 'money':
      return formatMoney({ amountMinor: value, currency: 'GBP' });
    case 'percentage':
      return `${numbers.format(value)}%`;
    case 'hours':
      return `${numbers.format(value)} ${value === 1 ? 'hour' : 'hours'}`;
    default:
      return unitLabel === '' ? numbers.format(value) : `${numbers.format(value)} ${unitLabel}`;
  }
}

/** A figure as it is typed into a box: money in pounds, without a sign or separators. */
export function figureText(unit: IndicatorUnit, value: number): string {
  return editableNumber(unit === 'money' ? value / 100 : value);
}

export type Figure = { value: number } | { problem: string };

/** What was typed in a box, as a stored figure, or the words about what is wrong with it. */
export function parseFigure(unit: IndicatorUnit, text: string): Figure {
  const clean = text.trim() === '' ? '' : (plainNumber(text) ?? 'no');
  const pattern = unit === 'money' ? /^\d+(\.\d{1,2})?$/ : /^\d+(\.\d+)?$/;
  if (clean === '') return { problem: 'Enter a figure, such as 120.' };
  if (!pattern.test(clean)) {
    return {
      problem:
        unit === 'money'
          ? `Enter an amount in pounds, with up to 2 decimal places, such as ${editableNumber('2500.50')}.`
          : 'Enter a figure using digits only, such as 120.',
    };
  }
  const value = unit === 'money' ? Math.round(Number(clean) * 100) : Number(clean);
  const problem = figureProblem(unit, value);
  return problem === null ? { value } : { problem };
}

/** What a figure's box is called, with its unit where that helps. */
export function figureLabel(name: string, measure: Measure | undefined): string {
  if (measure?.unit === 'money') return `${name} (£)`;
  if (measure?.unit === 'percentage') return `${name} (%)`;
  if (measure?.unit === 'hours') return `${name} (hours)`;
  if (measure !== undefined && measure.unitLabel !== '') return `${name} (${measure.unitLabel})`;
  return name;
}
