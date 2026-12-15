// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { monthsBefore, scheduleKey, tickName } from './CommitmentsPage.tsx';

describe('the commitments page', () => {
  it('counts months back across the turn of a year', () => {
    expect(monthsBefore('2027-04', 12)).toBe('2026-04');
    expect(monthsBefore('2027-01', 1)).toBe('2026-12');
    expect(monthsBefore('2027-04', 0)).toBe('2027-04');
  });

  it('asks for the months a period covers', () => {
    expect(scheduleKey('2027-04', 'next12', '')).toBe('|12|');
    expect(scheduleKey('2027-04', 'around', 'p1')).toBe('2026-04|24|p1');
    expect(scheduleKey('2027-04', 'next36', '')).toBe('|36|');
  });

  it('puts the year on January only', () => {
    expect(tickName('2027-04')).toBe('Apr');
    expect(tickName('2028-01')).toBe('Jan 28');
  });
});
