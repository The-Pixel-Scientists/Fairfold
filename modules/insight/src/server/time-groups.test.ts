// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { periodsBetween } from '../contracts/index.ts';
import { bucketOf } from './time-groups.ts';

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

  it('puts a date in the financial year that starts in the funder’s own month', () => {
    expect(bucketOf('2026-03-31', 'financial_year', 'UTC', 4)).toBe('2025-04/2026-03');
    expect(bucketOf('2026-04-01', 'financial_year', 'UTC', 4)).toBe('2026-04/2027-03');
    expect(bucketOf('2026-12-31', 'financial_year', 'UTC', 1)).toBe('2026-01/2026-12');
    expect(bucketOf('2026-08-31', 'financial_year', 'UTC', 9)).toBe('2025-09/2026-08');
    // 23:30 on 31 March in UTC is 1 April in London, so the next financial year.
    expect(bucketOf('2026-03-31T23:30:00.000Z', 'financial_year', 'Europe/London', 4)).toBe(
      '2026-04/2027-03',
    );
  });

  it('lists every financial year from the first to the last', () => {
    expect(periodsBetween(['2026-04/2027-03', '2023-04/2024-03'], 'financial_year', 100)).toEqual([
      '2023-04/2024-03',
      '2024-04/2025-03',
      '2025-04/2026-03',
      '2026-04/2027-03',
    ]);
    expect(periodsBetween(['2025-01/2025-12', '2026-01/2026-12'], 'financial_year', 100)).toEqual([
      '2025-01/2025-12',
      '2026-01/2026-12',
    ]);
  });
});
