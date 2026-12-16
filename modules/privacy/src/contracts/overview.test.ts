// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { breachStep, monthsTo, nextMonth, startOfDayIn } from './overview.ts';

describe('the overview’s arithmetic', () => {
  it('puts a breach on the step it waits for', () => {
    const told = { icoNotified: true, subjectsNotified: true };
    expect(breachStep({ latest: null, icoNotified: false, subjectsNotified: false })).toBe(
      'assess',
    );
    expect(
      breachStep({
        latest: { notifyIco: true, notifySubjects: true },
        icoNotified: false,
        subjectsNotified: false,
      }),
    ).toBe('tell_ico');
    expect(
      breachStep({
        latest: { notifyIco: true, notifySubjects: true },
        icoNotified: true,
        subjectsNotified: false,
      }),
    ).toBe('tell_people');
    expect(breachStep({ latest: { notifyIco: true, notifySubjects: true }, ...told })).toBe('done');
    expect(
      breachStep({
        latest: { notifyIco: false, notifySubjects: false },
        icoNotified: false,
        subjectsNotified: false,
      }),
    ).toBe('done');
  });

  it('counts months back across a year end', () => {
    expect(monthsTo('2027-02-14', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2027-01')).toBe('2027-02');
  });

  it('finds midnight in the funder’s time zone, in summer and winter', () => {
    expect(startOfDayIn('2027-07-01', 'Europe/London').toISOString()).toBe(
      '2027-06-30T23:00:00.000Z',
    );
    expect(startOfDayIn('2027-01-01', 'Europe/London').toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
    expect(startOfDayIn('2027-01-01', 'America/New_York').toISOString()).toBe(
      '2027-01-01T05:00:00.000Z',
    );
  });
});
