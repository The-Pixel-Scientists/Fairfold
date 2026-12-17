// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { nextSendAt } from './schedule-time.ts';

const LONDON = 'Europe/London';

describe('when a scheduled report next falls due', () => {
  it('comes round on the weekday at the hour on the funder’s clock', () => {
    // Wednesday 6 January 2027, 10:00 UTC; Monday at 09:00 is the 11th.
    const after = new Date('2027-01-06T10:00:00Z');
    expect(nextSendAt({ frequency: 'weekly', day: 1, hour: 9 }, LONDON, after).toISOString()).toBe(
      '2027-01-11T09:00:00.000Z',
    );
    // Wednesday itself, later the same day.
    expect(nextSendAt({ frequency: 'weekly', day: 3, hour: 11 }, LONDON, after).toISOString()).toBe(
      '2027-01-06T11:00:00.000Z',
    );
    // Wednesday at the same moment is next week's.
    expect(nextSendAt({ frequency: 'weekly', day: 3, hour: 10 }, LONDON, after).toISOString()).toBe(
      '2027-01-13T10:00:00.000Z',
    );
  });

  it('keeps the hour on the clock across summer time', () => {
    // 1 June 2027 at 08:00 in London is 07:00 UTC.
    expect(
      nextSendAt(
        { frequency: 'monthly', day: 1, hour: 8 },
        LONDON,
        new Date('2027-05-15T00:00:00Z'),
      ).toISOString(),
    ).toBe('2027-06-01T07:00:00.000Z');
  });

  it('moves a monthly day on to next month once it has passed', () => {
    expect(
      nextSendAt(
        { frequency: 'monthly', day: 28, hour: 23 },
        'Pacific/Auckland',
        new Date('2027-02-28T10:00:00Z'),
      ).toISOString(),
    ).toBe('2027-03-28T10:00:00.000Z');
  });

  it('sends an hour the clock skips at the first hour after it', () => {
    // 28 March 2027: London's clocks go from 01:00 to 02:00.
    expect(
      nextSendAt(
        { frequency: 'weekly', day: 7, hour: 1 },
        LONDON,
        new Date('2027-03-27T12:00:00Z'),
      ).toISOString(),
    ).toBe('2027-03-28T01:00:00.000Z');
  });
});
