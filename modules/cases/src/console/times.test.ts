// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { instantIn, localAt } from './times.ts';

describe('times typed in a form', () => {
  it('reads a time in winter and in summer where the organisation is', () => {
    expect(instantIn('2027-01-10T09:30', 'Europe/London')).toBe('2027-01-10T09:30:00.000Z');
    expect(instantIn('2027-07-10T09:30', 'Europe/London')).toBe('2027-07-10T08:30:00.000Z');
    expect(instantIn('2027-07-10T09:30', 'America/New_York')).toBe('2027-07-10T13:30:00.000Z');
  });

  it('gives the same time back', () => {
    const zone = 'Pacific/Auckland';
    expect(localAt(zone, new Date(instantIn('2027-04-04T23:05', zone) ?? ''))).toBe(
      '2027-04-04T23:05',
    );
  });

  it('refuses half a time', () => {
    expect(instantIn('2027-04-04', 'Europe/London')).toBeNull();
    expect(instantIn('', 'Europe/London')).toBeNull();
  });
});
