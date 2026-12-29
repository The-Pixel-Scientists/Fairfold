// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { bandOf } from './reach.ts';

it.each([
  ['2026-12-29', 'three'],
  ['2026-09-30', 'three'],
  ['2026-09-29', 'six'],
  ['2026-06-29', 'year'],
  ['2025-12-30', 'year'],
  ['2025-12-29', 'older'],
  [null, 'never'],
] as const)('puts %s in the band "%s" on 29 December 2026', (on, band) => {
  expect(bandOf(on, '2026-12-29')).toBe(band);
});
