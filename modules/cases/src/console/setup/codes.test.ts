// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { listItemSchema } from '../../contracts/index.ts';
import { codeFor } from './codes.ts';

describe('the code of a new list item', () => {
  it('comes from its name', () => {
    expect(codeFor('Food bank', [])).toBe('food_bank');
    expect(codeFor('  3rd-party café visit! ', [])).toBe('rd_party_cafe_visit');
  });

  it('is never one already used', () => {
    expect(codeFor('Other', ['other', 'other_2'])).toBe('other_3');
  });

  it('is always one the contract takes', () => {
    for (const label of ['Ymweliad cartref', '訪問', '--', 'x'.repeat(80), 'A'.repeat(33) + ' b']) {
      const code = codeFor(label, []);
      expect(listItemSchema.shape.code.safeParse(code).success, code).toBe(true);
    }
  });
});
