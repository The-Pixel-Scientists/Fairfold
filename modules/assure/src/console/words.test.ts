// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { statusTone, statusWords } from './words.ts';

// #984: Companies House's "administration" and its like are kept as "other".
it('never shows a status it has no word for as good news', () => {
  expect(statusTone('other')).toBe('warning');
  expect(statusWords.other).toBe('Other, so check the register');
  for (const status of ['removed', 'dissolved', 'in_liquidation']) {
    expect(statusTone(status)).toBe('danger');
  }
  expect(statusTone('active')).toBe('success');
  expect(statusTone('registered')).toBe('success');
});
