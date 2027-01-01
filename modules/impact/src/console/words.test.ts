// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { unitWord } from '../contracts/index.ts';
import type { IndicatorUnit, Measure } from '../contracts/index.ts';
import {
  captionFrom,
  countedWords,
  figureLabel,
  figureText,
  formatDay,
  formatFigure,
  formatPeriod,
  parseFigure,
  progressPercent,
  scopeWords,
} from './words.ts';

const of = (unit: IndicatorUnit, unitLabel = ''): Measure => ({
  unit,
  unitLabel,
  currency: unit === 'money' ? 'GBP' : null,
});
const euros: Measure = { ...of('money'), currency: 'EUR' };
const yen: Measure = { ...of('money'), currency: 'JPY' };

const summary = (value: number | null, target: number | null, baseline: number | null = null) => ({
  indicatorId: '5c0f2f0e-1c5b-4b0a-9a39-0c0c3f1f6d11',
  value,
  resultCount: value === null ? 0 : 1,
  latestPeriodEnd: null,
  target,
  towardsTarget: value,
  baseline,
});

describe('countedWords', () => {
  const figures = { value: 417, target: 400, towardsTarget: 342 };

  it('says what progress counts when that is less than the whole result', () => {
    expect(countedWords(figures, of('people'))).toBe(
      'Counts 342, in the dates and programme of the target',
    );
    expect(countedWords({ ...figures, towardsTarget: null }, of('people'))).toBe(
      'No results in the dates and programme of the target yet',
    );
  });

  it('says nothing when every result counts, or there is no target', () => {
    expect(countedWords({ ...figures, towardsTarget: 417 }, of('people'))).toBeNull();
    expect(
      countedWords({ value: 417, target: null, towardsTarget: null }, of('people')),
    ).toBeNull();
  });
});

describe('figures', () => {
  it('shows money in pounds, percentages with a sign and other numbers with separators', () => {
    expect(formatFigure(of('money'), 2_500_000)).toBe('£25,000');
    expect(formatFigure(of('money'), 1250)).toBe('£12.50');
    expect(formatFigure(of('percentage'), 62.5)).toBe('62.5%');
    expect(formatFigure(of('count'), 12_345)).toBe('12,345');
    expect(formatFigure(of('hours'), 1)).toBe('1 hour');
    expect(formatFigure(of('hours'), 7.5)).toBe('7.5 hours');
  });

  it("shows a count with the funder's own word for it, and names it on the figure's box", () => {
    const sessions = of('count', 'sessions');
    expect(formatFigure(sessions, 1200)).toBe('1,200 sessions');
    expect(formatFigure(of('number', 'tonnes'), 2.5)).toBe('2.5 tonnes');
    expect(figureLabel('Result', sessions)).toBe('Result (sessions)');
    expect(figureLabel('Target', of('money'))).toBe('Target (£)');
    expect(figureLabel('Target', of('people'))).toBe('Target');
    expect(figureLabel('Target', undefined)).toBe('Target');
  });

  it("says whose work a target or result is about by the programme's title", () => {
    const programmes = [{ id: 'a', title: 'Digital Inclusion' }];
    expect(scopeWords(null, programmes)).toBe('All programmes');
    expect(scopeWords('a', programmes)).toBe('Digital Inclusion');
    expect(scopeWords('b', programmes)).toBe('One programme');
  });

  it('types money in pounds and everything else as stored', () => {
    expect(figureText(of('money'), 1250)).toBe('12.5');
    expect(figureText(of('people'), 40)).toBe('40');
  });

  it('reads money in pounds into pence', () => {
    expect(parseFigure(of('money'), '£1,250.50'.replace('£', ''))).toEqual({ value: 125_050 });
    expect(parseFigure(of('money'), '3')).toEqual({ value: 300 });
  });

  it('says what is wrong with a figure, in words about the box', () => {
    expect(parseFigure(of('count'), '')).toEqual({ problem: 'Enter a figure, such as 120.' });
    expect(parseFigure(of('count'), 'lots')).toEqual({
      problem: 'Enter a figure using digits only, such as 120.',
    });
    expect(parseFigure(of('money'), '1.234')).toEqual({
      problem: 'Enter an amount in pounds, with up to 2 decimal places, such as 2500.50.',
    });
    expect(parseFigure(of('people'), '1.5')).toEqual({ problem: 'Enter a whole number.' });
    expect(parseFigure(of('percentage'), '101')).toEqual({
      problem: 'Enter a percentage from 0 to 100, with up to 2 decimal places.',
    });
    expect(parseFigure(of('hours'), '7.25')).toEqual({ value: 7.25 });
  });

  it("keeps money in the indicator's own currency, with the places that currency has", () => {
    expect(formatFigure(euros, 2_500_050)).toBe('€25,000.50');
    expect(formatFigure(yen, 2500)).toBe('JP¥2,500');
    expect(figureLabel('Result', euros)).toBe('Result (€)');
    expect(unitWord(euros)).toBe('EUR');
    expect(figureText(yen, 2500)).toBe('2500');
    expect(parseFigure(yen, '2,500')).toEqual({ value: 2500 });
    expect(parseFigure(yen, '2500.50')).toEqual({
      problem: 'Enter an amount in Japanese Yen, as a whole number, such as 2500.',
    });
    expect(parseFigure(euros, '1.234')).toEqual({
      problem: 'Enter an amount in Euro, with up to 2 decimal places, such as 2500.50.',
    });
  });
});

describe('progress', () => {
  it('counts towards the target when higher is better', () => {
    expect(progressPercent(summary(30, 120), 'increase')).toBe(25);
    expect(progressPercent(summary(150, 120), 'increase')).toBe(125);
  });

  it('counts from the baseline down to the target when lower is better', () => {
    expect(progressPercent(summary(60, 20, 100), 'decrease')).toBe(50);
    expect(progressPercent(summary(120, 20, 100), 'decrease')).toBe(0);
  });

  it('gives no figure without a result, a target, or a distance to cover', () => {
    expect(progressPercent(summary(null, 10), 'increase')).toBeNull();
    expect(progressPercent(summary(5, null), 'increase')).toBeNull();
    expect(progressPercent(summary(5, 0), 'increase')).toBeNull();
    expect(progressPercent(summary(5, 10, null), 'decrease')).toBeNull();
    expect(progressPercent(summary(5, 10, 10), 'decrease')).toBeNull();
  });
});

describe('periods', () => {
  it('writes dates in full', () => {
    expect(formatDay('2026-04-01')).toBe('1 April 2026');
    expect(formatPeriod('2026-04-01', '2027-03-31')).toBe('1 April 2026 to 31 March 2027');
    expect(formatDay('2026-04-01T23:30:00.000Z')).toBe('1 April 2026');
    expect(formatDay('soon')).toBe('soon');
  });
});

describe('a first caption for an evidence file', () => {
  it("is the file's name without its type, with underscores as spaces", () => {
    expect(captionFrom('Attendance summary.pdf')).toBe('Attendance summary');
    expect(captionFrom('Walk_register_2026.xlsx')).toBe('Walk register 2026');
    expect(captionFrom('.pdf')).toBe('.pdf');
    expect(captionFrom('Notes')).toBe('Notes');
    expect(captionFrom(`${'a'.repeat(250)}.pdf`)).toHaveLength(200);
  });
});
