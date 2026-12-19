// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { endedUnderspend } from './spend.ts';

const line = (
  year: number,
  quarter: number | null,
  committedMinor: number,
  actualMinor: number | null,
) => ({
  year,
  quarter,
  committedMinor,
  actualMinor,
});

describe('the underspend so far', () => {
  it('counts only periods that have ended, with spending recorded', () => {
    expect(
      endedUnderspend(
        [
          line(2026, 1, 10_000, 8_000),
          line(2026, 2, 10_000, 9_000),
          // The quarter still running is left out, however little is spent.
          line(2026, 4, 10_000, 1_000),
          // So is a period with nothing reported.
          line(2026, 3, 10_000, null),
        ],
        '2026-12-19',
      ),
    ).toBe(3_000);
  });

  it('counts a quarter from the day after its last day, and a year line from the year end', () => {
    expect(endedUnderspend([line(2026, 3, 5_000, 0)], '2026-09-30')).toBe(0);
    expect(endedUnderspend([line(2026, 3, 5_000, 0)], '2026-10-01')).toBe(5_000);
    expect(endedUnderspend([line(2026, null, 5_000, 0)], '2026-12-31')).toBe(0);
    expect(endedUnderspend([line(2026, null, 5_000, 0)], '2027-01-01')).toBe(5_000);
  });

  it('is never below nothing', () => {
    expect(endedUnderspend([line(2025, 1, 1_000, 3_000)], '2026-01-01')).toBe(0);
  });
});
