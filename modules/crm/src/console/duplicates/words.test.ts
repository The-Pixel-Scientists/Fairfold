// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { matchWords } from './words.ts';

describe('why two records match, in words', () => {
  it('leaves out a reason that a stronger one already says', () => {
    expect(matchWords(['name_and_postcode', 'name'])).toBe('Similar name and the same postcode');
    expect(matchWords(['verified_identifier', 'claimed_identifier', 'email'])).toBe(
      'Same verified number, Same email address',
    );
  });

  it('keeps every reason when none covers another', () => {
    expect(matchWords(['name'])).toBe('Similar name');
    expect(matchWords(['claimed_identifier', 'name'])).toBe(
      'Same number, not verified, Similar name',
    );
  });
});
