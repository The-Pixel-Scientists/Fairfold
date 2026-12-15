// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { nextMonth, stateOf, yearEndOf } from './commitments.ts';

describe('the commitment schedule', () => {
  it('ends the financial year in the month before it starts', () => {
    expect(yearEndOf('2026-12-14', 4)).toBe('2027-03-31');
    expect(yearEndOf('2027-03-31', 4)).toBe('2027-03-31');
    expect(yearEndOf('2027-04-01', 4)).toBe('2028-03-31');
    expect(yearEndOf('2027-06-01', 1)).toBe('2027-12-31');
    expect(yearEndOf('2028-01-15', 3)).toBe('2028-02-29');
  });

  it('turns the year after December', () => {
    expect(nextMonth('2027-12')).toBe('2028-01');
    expect(nextMonth('2027-09')).toBe('2027-10');
  });

  it('takes the paid date from Payments once an instalment is sent', () => {
    const sent = new Date();
    expect(stateOf({ paid_on: null, requested_at: null }, undefined)).toEqual({
      state: 'scheduled',
      paidOn: null,
    });
    expect(stateOf({ paid_on: '2027-01-02', requested_at: null }, undefined)).toEqual({
      state: 'paid',
      paidOn: '2027-01-02',
    });
    expect(
      stateOf({ paid_on: null, requested_at: sent }, { status: 'in_run', paidOn: null }),
    ).toEqual({ state: 'in_run', paidOn: null });
    expect(
      stateOf({ paid_on: null, requested_at: sent }, { status: 'paid', paidOn: '2027-02-03' }),
    ).toEqual({ state: 'paid', paidOn: '2027-02-03' });
    // Cancelled in Payments: back to waiting to be sent.
    expect(stateOf({ paid_on: null, requested_at: sent }, undefined)).toEqual({
      state: 'scheduled',
      paidOn: null,
    });
  });
});
