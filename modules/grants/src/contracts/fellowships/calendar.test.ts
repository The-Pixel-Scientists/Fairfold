// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  addMonths,
  daysFrom,
  fellowshipStanding,
  pauseToReturnFrom,
  reviewDates,
  stipendInstalments,
} from './calendar.ts';

const dates = { startsOn: '2027-01-01', endsOn: '2028-12-31' };
const pause = { kind: 'pause', effectiveOn: '2027-06-01' } as const;
const back = { kind: 'return', effectiveOn: '2027-09-01' } as const;

describe('where a fellowship stands', () => {
  it.each([
    ['upcoming', '2026-12-31', []],
    ['active', '2027-01-01', []],
    ['active', '2028-12-31', []],
    ['finished', '2029-01-01', []],
    ['active', '2027-05-31', [pause]],
    ['paused', '2027-06-01', [pause]],
    ['paused', '2027-08-31', [pause, back]],
    ['active', '2027-09-01', [pause, back]],
  ] as const)('reads as %s on %s', (standing, today, changes) => {
    expect(fellowshipStanding(dates, changes, today)).toBe(standing);
  });

  it('reads as ended early from its new last day', () => {
    const ended = { ...dates, endsOn: '2027-07-01' };
    const change = { kind: 'early_end', effectiveOn: '2027-07-01' } as const;
    expect(fellowshipStanding(ended, [change], '2027-06-30')).toBe('active');
    expect(fellowshipStanding(ended, [change], '2027-07-01')).toBe('ended_early');
  });

  it('finds the pause a return would end, even one that has not begun', () => {
    expect(pauseToReturnFrom([pause])).toBe(pause);
    expect(pauseToReturnFrom([pause, back])).toBeUndefined();
  });
});

describe('the days things fall on', () => {
  it('keeps to the last day of a shorter month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-01-31', 13)).toBe('2028-02-29');
    expect(daysFrom('2027-06-01', '2027-09-01')).toBe(92);
  });

  it('divides a stipend evenly and puts what is left on the last instalment', () => {
    const instalments = stipendInstalments(100_00, '2027-01-01', '2027-07-01', 1);
    expect(instalments.map(({ dueOn }) => dueOn)).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-03-01',
      '2027-04-01',
      '2027-05-01',
      '2027-06-01',
    ]);
    expect(instalments[0]?.amountMinor).toBe(16_66);
    expect(instalments.at(-1)?.amountMinor).toBe(16_70);
    expect(instalments.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(100_00);
    expect(stipendInstalments(5, '2027-01-01', '2027-07-01', 1)).toEqual([]);
  });

  it('plans reviews through the fellowship and one on its last day', () => {
    expect(reviewDates(dates, 6)).toEqual(['2027-07-01', '2028-01-01', '2028-07-01', '2028-12-31']);
    expect(reviewDates({ startsOn: '2027-01-01', endsOn: '2027-03-01' }, 6)).toEqual([
      '2027-03-01',
    ]);
  });
});
