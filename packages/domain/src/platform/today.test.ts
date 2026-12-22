// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { addDays, addMonths, todayIn } from './today.ts';

describe('todayIn (#239)', () => {
  // 23:30 UTC on 19 December: already the 20th east of Greenwich, still the
  // 19th to the west, and the 19th in London.
  const lateEvening = new Date('2026-12-19T23:30:00Z');

  it('is the next day for a funder east of Greenwich', () => {
    expect(todayIn('Pacific/Auckland', lateEvening)).toBe('2026-12-20');
    expect(todayIn('Europe/Berlin', lateEvening)).toBe('2026-12-20');
  });

  it('is the same day for a funder west of it', () => {
    expect(todayIn('America/Los_Angeles', lateEvening)).toBe('2026-12-19');
    expect(todayIn('Europe/London', lateEvening)).toBe('2026-12-19');
  });

  it('follows summer time: 23:30 UTC in July is already tomorrow in London', () => {
    expect(todayIn('Europe/London', new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02');
  });

  it('falls back to UTC for a zone it does not know', () => {
    expect(todayIn('Nowhere/Atlantis', lateEvening)).toBe('2026-12-19');
  });
});

describe('addMonths', () => {
  it('keeps the day, or takes the last of a shorter month', () => {
    expect(addMonths('2026-03-15', 12)).toBe('2027-03-15');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
    expect(addMonths('2027-01-15', -2)).toBe('2026-11-15');
  });
});

describe('addDays', () => {
  it('moves across months and years, forward and back', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2026-10-25', 30)).toBe('2026-11-24');
  });
});
