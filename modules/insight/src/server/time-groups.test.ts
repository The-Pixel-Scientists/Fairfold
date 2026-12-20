// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { bucketOf, periodsBetween } from './time-groups.ts';

describe('a date or time by its period', () => {
  it('counts a time on the funder’s calendar, not UTC’s', () => {
    // 23:30 on 31 March in UTC is half past midnight on 1 April in London (summer time).
    expect(bucketOf('2026-03-31T23:30:00.000Z', 'month', 'Europe/London')).toBe('2026-04');
    expect(bucketOf('2026-03-31T23:30:00.000Z', 'month', 'UTC')).toBe('2026-03');
    expect(bucketOf('2026-03-31T23:30:00.000Z', 'quarter', 'Europe/London')).toBe('2026-Q2');
  });

  it('takes a date as it is, and leaves what is not a date unbucketed', () => {
    expect(bucketOf('2026-12-31', 'year', 'Pacific/Auckland')).toBe('2026');
    expect(bucketOf('2026-12-31', 'quarter', 'UTC')).toBe('2026-Q4');
    expect(bucketOf(null, 'month', 'UTC')).toBeNull();
    expect(bucketOf('not a date', 'month', 'UTC')).toBeNull();
    expect(bucketOf(42, 'month', 'UTC')).toBeNull();
  });

  it('lists every period from the first to the last, across a year’s end, up to a limit', () => {
    expect(periodsBetween(['2027-02', '2026-11'], 'month', 100)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(periodsBetween(['2026-Q3', '2027-Q2'], 'quarter', 100)).toEqual([
      '2026-Q3',
      '2026-Q4',
      '2027-Q1',
      '2027-Q2',
    ]);
    expect(periodsBetween(['2024', '2026'], 'year', 2)).toEqual(['2024', '2025']);
    expect(periodsBetween([], 'year', 10)).toEqual([]);
  });
});
