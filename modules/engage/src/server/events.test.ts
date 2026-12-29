// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { figureDays } from './events.ts';

describe('the days the event figures count from', () => {
  it('are the organisation’s own, not the server’s, just after midnight in summer', () => {
    // 00:30 on 2 July in London is still 1 July in UTC.
    const now = new Date('2026-07-01T23:30:00.000Z');
    expect(figureDays('Europe/London', now)).toEqual({
      today: '2026-07-02',
      yearAgo: '2025-07-02',
    });
    expect(figureDays('Pacific/Auckland', now).today).toBe('2026-07-02');
    expect(figureDays('America/Los_Angeles', now).today).toBe('2026-07-01');
  });

  it('take 28 February for a year before 29 February', () => {
    expect(figureDays('Europe/London', new Date('2028-02-29T12:00:00.000Z'))).toEqual({
      today: '2028-02-29',
      yearAgo: '2027-02-28',
    });
  });
});
