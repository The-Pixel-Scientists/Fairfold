// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { GrantRating, ScorecardRow } from '../../contracts/index.ts';
import { grantsBehind } from './paths.ts';
import {
  checkRule,
  checksTakeaway,
  measureRule,
  monthsTakeaway,
  sinceLastMonth,
  sortProgrammes,
  whyRated,
} from './words.ts';

const checked = (rating: 'red' | 'amber' | 'green' | null, words: string) => ({
  check: 'reports' as const,
  rating,
  words,
});

const rated = (change: Partial<GrantRating>): GrantRating => ({
  rating: 'green',
  workedOut: 'green',
  checks: [],
  byHand: null,
  ...change,
});

const row = (title: string, change: Partial<ScorecardRow> = {}): ScorecardRow => ({
  id: null,
  title,
  live: 1,
  awardedMinor: 0,
  paidMinor: 0,
  rating: 'green',
  counts: { red: 0, amber: 0, green: 1, none: 0 },
  measures: [],
  checks: [],
  ...change,
});

const months = [
  { day: '2026-11-30', red: 6, amber: 8, green: 131, none: 5 },
  { day: '2026-12-29', red: 15, amber: 1, green: 130, none: 5 },
];

describe('why a grant has its rating', () => {
  it('gives every check as red as it, and no other', () => {
    const checks = [
      checked('red', '1 report is 45 days late'),
      checked('amber', 'It ended 40 days ago and is not closed'),
      checked('red', 'Spending is 53% under plan'),
    ];
    expect(whyRated(rated({ rating: 'red', workedOut: 'red', checks }))).toBe(
      'Because 1 report is 45 days late and spending is 53% under plan.',
    );
  });

  it('says how many checks a green one passed, and that nothing was checked', () => {
    const checks = [checked('green', 'No report is late'), checked(null, 'It has no conditions')];
    expect(whyRated(rated({ checks }))).toBe('The one check made is green.');
    expect(whyRated(rated({ rating: null, workedOut: null }))).toBe(
      'There is nothing on this grant to check yet.',
    );
  });

  it('gives the reason staff wrote for one set by hand', () => {
    const byHand = {
      rating: 'red' as const,
      reason: 'The lead has left.',
      until: '2027-01-31',
      by: null,
      at: '2026-12-01T09:00:00.000Z',
    };
    expect(whyRated(rated({ rating: 'red', byHand }))).toBe('The lead has left.');
  });
});

describe('the words beside the figures', () => {
  it('say the thresholds in their own units', () => {
    expect(checkRule('reports', { on: true, amber: 1, red: 28 })).toBe(
      'Amber from 1 day, red from 28 days',
    );
    expect(checkRule('end_date', { on: true, amber: 30, red: 90 })).toBe(
      'Amber 30 days after it ends, red 90 days after',
    );
    expect(checkRule('risks', { on: true, amber: 10, red: 15 })).toBe(
      'Amber from 10 of 25, red from 15 of 25',
    );
    expect(measureRule('on_track', { on: true, amber: 80, red: 60 })).toBe(
      'Amber below 80%, red below 60%',
    );
    expect(measureRule('spending', { on: true, amber: 10, red: 25 })).toBe(
      'Amber from 10%, red from 25%',
    );
  });

  it('compare today with the end of last month', () => {
    expect(sinceLastMonth(15, months, 'red')).toBe('Up from 6 at the end of November');
    expect(sinceLastMonth(1, months, 'amber')).toBe('Down from 8 at the end of November');
    expect(sinceLastMonth(5, months, 'none')).toBe('The same as at the end of November');
    expect(monthsTakeaway(months)).toBe(
      '16 of 151 live grants are red or amber today, up from 14 at the end of November.',
    );
  });

  it('name the check that finds the most', () => {
    const checks = [
      { check: 'reports' as const, checked: 140, amber: 2, red: 8 },
      { check: 'spending' as const, checked: 5, amber: 0, red: 5 },
    ];
    expect(checksTakeaway(row('All', { checks }))).toBe(
      'Most often it is reports: 10 of the 140 grants checked are red or amber.',
    );
    expect(checksTakeaway(row('All'))).toBe('No check finds a grant red or amber today.');
  });
});

it('puts the reddest programme first and those not rated last, by name within each', () => {
  const rows = [
    row('A', { rating: null }),
    row('B'),
    row('C', { rating: 'red', live: 9 }),
    row('D', { rating: 'red' }),
  ];
  const titles = (key: 'programme' | 'rating' | 'live', direction: 'ascending' | 'descending') =>
    sortProgrammes(rows, { key, direction })
      .map(({ title }) => title)
      .join('');
  expect(titles('rating', 'ascending')).toBe('CDBA');
  expect(titles('programme', 'descending')).toBe('DCBA');
  expect(titles('live', 'descending')).toBe('CABD');
});

it('opens the register with the filters that count the same grants', () => {
  expect(grantsBehind({ status: 'live', rating: 'red' }, 'p1')).toBe(
    '/grants?status=live&rating=red&programme=p1',
  );
  expect(grantsBehind({ measure: 'spending' }, null)).toBe('/grants?measure=spending');
});
