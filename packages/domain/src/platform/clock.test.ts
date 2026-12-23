// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { instantAt, localAt } from './clock.ts';

describe('local clock times', () => {
  it('read back as they were written, each side of a clock change', () => {
    for (const local of ['2027-03-27T09:00', '2027-03-28T09:00', '2027-10-31T09:00']) {
      const instant = instantAt('Europe/London', local);
      expect(instant).not.toBeNull();
      expect(localAt('Europe/London', instant ?? new Date(0))).toBe(local);
    }
    expect(instantAt('Europe/London', '2027-03-27T09:00')?.toISOString()).toBe(
      '2027-03-27T09:00:00.000Z',
    );
    expect(instantAt('Europe/London', '2027-03-28T09:00')?.toISOString()).toBe(
      '2027-03-28T08:00:00.000Z',
    );
  });

  it('refuse a time the clocks skip and a day that is not on the calendar', () => {
    expect(instantAt('Europe/London', '2027-03-28T01:30')).toBeNull();
    expect(instantAt('Europe/London', '2027-02-30T09:00')).toBeNull();
    expect(instantAt('Europe/London', 'tomorrow')).toBeNull();
  });

  it('take the first of a time the clocks show twice', () => {
    expect(instantAt('Europe/London', '2027-10-31T01:30')?.toISOString()).toBe(
      '2027-10-31T00:30:00.000Z',
    );
  });
});
