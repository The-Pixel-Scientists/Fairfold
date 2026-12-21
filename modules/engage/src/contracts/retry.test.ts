// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { RETRY_WINDOW_DAYS, withinRetryWindow } from './index.ts';

describe('how long failed emails may be tried again', () => {
  const now = new Date('2027-03-10T12:00:00.000Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  it('allows a week from when the mailing finished, and no longer', () => {
    expect(RETRY_WINDOW_DAYS).toBe(7);
    expect(withinRetryWindow(daysAgo(1), now)).toBe(true);
    expect(withinRetryWindow(daysAgo(7), now)).toBe(true);
    expect(withinRetryWindow(daysAgo(7.01), now)).toBe(false);
    expect(withinRetryWindow(daysAgo(800).toISOString(), now)).toBe(false);
  });

  it('does not stop a mailing with no finish time', () => {
    expect(withinRetryWindow(null, now)).toBe(true);
  });
});
