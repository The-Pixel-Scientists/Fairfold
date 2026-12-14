// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { monthsBetween, monthStart } from './requests.ts';

describe('the payments ledger', () => {
  it('starts the last twelve months on the first of a month', () => {
    expect(monthStart('2026-12-14', 11)).toBe('2026-01-01');
    expect(monthStart('2027-02-03', 2)).toBe('2026-12-01');
  });

  it('counts every month in a span, across the turn of a year', () => {
    expect(monthsBetween('2026-11-20', '2027-02-01')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(monthsBetween('2027-02-01', '2026-11-20')).toEqual([]);
  });
});
