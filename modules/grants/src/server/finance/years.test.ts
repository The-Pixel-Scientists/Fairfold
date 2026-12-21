// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { yearName, yearOfDay } from './years.ts';

describe("the funder's own years (#349)", () => {
  it('counts a day in the financial year it falls in', () => {
    expect(yearOfDay('2026-03-31', 4)).toBe(2025);
    expect(yearOfDay('2026-04-01', 4)).toBe(2026);
    expect(yearOfDay('2026-12-21', 1)).toBe(2026);
    expect(yearOfDay('2026-01-01', 1)).toBe(2026);
  });

  it('names a year as the accounts do', () => {
    expect(yearName(2025, 4)).toBe('2025/26');
    expect(yearName(2099, 7)).toBe('2099/00');
    expect(yearName(2026, 1)).toBe('2026');
  });
});
