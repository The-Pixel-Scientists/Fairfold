// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures in the words both apps show them in: the console's impact screens
// and the portal's page where a grantee reports figures, so a figure reads
// the same on both sides.

import { formatMoney } from '@pixel-scientists/domain/platform';

import { figureProblem } from './figures.ts';
import type { IndicatorAggregation, IndicatorDirection, IndicatorUnit } from './frameworks.ts';
import type { ResultSource } from './results.ts';

/** What a figure is of: its indicator's unit and, for a count or another number, the funder's word for it. */
export interface Measure {
  readonly unit: IndicatorUnit;
  readonly unitLabel: string;
}

const numbers = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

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
  return unit === 'money' ? String(value / 100) : String(value);
}

export type Figure = { value: number } | { problem: string };

/** What was typed in a box, as a stored figure, or the words about what is wrong with it. */
export function parseFigure(unit: IndicatorUnit, text: string): Figure {
  const clean = text.replace(/[,\s]/g, '');
  const pattern = unit === 'money' ? /^\d+(\.\d{1,2})?$/ : /^\d+(\.\d+)?$/;
  if (clean === '') return { problem: 'Enter a figure, such as 120.' };
  if (!pattern.test(clean)) {
    return {
      problem:
        unit === 'money'
          ? 'Enter an amount in pounds, with up to 2 decimal places, such as 2500.50.'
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

export const unitWords = {
  count: 'Count',
  people: 'People',
  percentage: 'Percentage',
  money: 'Money in pounds',
  hours: 'Hours',
  number: 'Other number',
} as const satisfies Record<IndicatorUnit, string>;

export const directionWords = {
  increase: 'A higher figure is better',
  decrease: 'A lower figure is better',
} as const satisfies Record<IndicatorDirection, string>;

export const aggregationWords = {
  sum: 'Add the results up',
  average: 'Average the results',
  latest: 'Use the latest result',
} as const satisfies Record<IndicatorAggregation, string>;

export const sourceWords = {
  manual: 'Our own measurement',
  monitoring_report: "A grantee's report",
} as const satisfies Record<ResultSource, string>;
