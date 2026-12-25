// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  approversText,
  ceilingText,
  formatCeiling,
  formatDay,
  parseCeiling,
  parseWhole,
  votesText,
} from './words.ts';

describe('governance words', () => {
  it('writes a date in full, and leaves anything else as it was', () => {
    expect(formatDay('2026-12-01')).toBe('1 December 2026');
    expect(formatDay('soon')).toBe('soon');
  });

  it('writes a ceiling in its currency, and no ceiling as any amount', () => {
    expect(formatCeiling(1_000_000, 'GBP')).toBe('Up to £10,000');
    expect(formatCeiling(1_000_000, 'EUR')).toBe('Up to €10,000');
    expect(formatCeiling(null, 'GBP')).toBe('Any amount');
    expect(ceilingText(250_050, 'GBP')).toBe('2500.5');
    expect(ceilingText(null, 'GBP')).toBe('');
    expect(ceilingText(250_000, 'JPY')).toBe('250000');
  });

  it('reads pounds typed in a box as pence, and an empty box as no ceiling', () => {
    expect(parseCeiling(' £10,000 ', 'GBP')).toEqual({ value: 1_000_000 });
    expect(parseCeiling('10,000', 'JPY')).toEqual({ value: 10_000 });
    expect(parseCeiling('2500.50', 'JPY')).toHaveProperty('problem');
    expect(parseCeiling('2500.50', 'GBP')).toEqual({ value: 250_050 });
    expect(parseCeiling('', 'GBP')).toEqual({ value: null });
    expect(parseCeiling('ten', 'GBP')).toHaveProperty('problem');
    expect(parseCeiling('1.999', 'GBP')).toHaveProperty('problem');
    expect(parseCeiling('1000000001', 'GBP')).toHaveProperty('problem');
  });

  it('reads a whole number within its limits', () => {
    expect(parseWhole(' 2 ', 1, 9, 'no')).toEqual({ value: 2 });
    expect(parseWhole('0', 1, 9, 'no')).toEqual({ problem: 'no' });
    expect(parseWhole('2.5', 1, 9, 'no')).toEqual({ problem: 'no' });
  });

  it('says how a vote fell and how many approvers it takes', () => {
    expect(votesText({ for: 6, against: 1, abstained: 0 })).toBe('6 for, 1 against, 0 abstained');
    expect(approversText(1)).toBe('1 approver');
    expect(approversText(2)).toBe('2 approvers');
  });
});
