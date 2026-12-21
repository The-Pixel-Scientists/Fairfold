// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { fileStem, plain } from './exports.ts';

const indicator = (unit: 'money' | 'people' | 'percentage') => ({
  outcomeId: 'o',
  name: 'An indicator',
  unit,
  unitLabel: '',
  direction: 'increase' as const,
  aggregation: 'sum' as const,
});

describe('the export files', () => {
  it('name the file after the framework, in plain lower-case words', () => {
    expect(fileStem('Youth outcomes 2027')).toBe('youth-outcomes-2027');
    expect(fileStem('  Café & Co’s “impact”  ')).toBe('cafe-co-s-impact');
    expect(fileStem('***')).toBe('framework');
    expect(fileStem('a'.repeat(59) + ' b')).toBe('a'.repeat(59));
  });

  it('give money in pounds and every other figure as it is stored', () => {
    expect(plain(indicator('money'), 250050)).toBe('2500.50');
    expect(plain(indicator('people'), 12)).toBe(12);
    expect(plain(indicator('percentage'), 37.5)).toBe(37.5);
    expect(plain(indicator('money'), null)).toBeNull();
    expect(plain(undefined, 4)).toBe(4);
  });
});
