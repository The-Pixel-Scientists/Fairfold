// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

import { setFormats } from '@pixel-scientists/domain/platform';
import { afterEach, describe, expect, it } from 'vitest';

import { formatShift, hoursText, minutesOf, wholeHours } from './format.ts';

const LONDON = 'Europe/London';

afterEach(() => {
  setFormats({ funder: null });
});

describe('when a shift is', () => {
  const morning = { startsAt: '2027-04-07T08:30:00Z', endsAt: '2027-04-07T11:00:00Z' };

  it('is said on the organisation’s own clock, with its weekday', () => {
    expect(formatShift(morning, LONDON)).toBe('Wed 7 Apr 2027, 9:30am to 12pm');
    expect(
      formatShift({ startsAt: '2027-04-07T21:00:00Z', endsAt: '2027-04-08T05:00:00Z' }, LONDON),
    ).toBe('Wed 7 Apr 2027, 10pm to Thu 8 Apr 2027, 6am');
  });

  it('follows the country the organisation chose', () => {
    setFormats({ funder: 'de-DE' });
    expect(formatShift(morning, LONDON)).toBe('Wed 7 Apr 2027, 09:30 to 12:00');
    expect(hoursText(1204 * 60)).toBe('1.204 hours');
  });
});

describe('time given', () => {
  it('is said in hours and minutes, and to the nearest hour in a figure', () => {
    expect([0, 1, 60, 150].map(hoursText)).toEqual([
      '0 minutes',
      '1 minute',
      '1 hour',
      '2 hours 30 minutes',
    ]);
    expect([0, 20, 89, 1204 * 60].map(wholeHours)).toEqual([
      '0 hours',
      'Under an hour',
      '1 hour',
      '1,204 hours',
    ]);
  });

  it('is read from two boxes, or refused', () => {
    expect(minutesOf('2', '30')).toBe(150);
    expect(minutesOf('', '45')).toBe(45);
    expect(minutesOf('1.5', '')).toBeNull();
    expect(minutesOf('1', '60')).toBeNull();
  });
});
