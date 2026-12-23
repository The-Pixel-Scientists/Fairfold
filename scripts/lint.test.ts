// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { lintParts } from './lint.ts';

describe('the parts pnpm lint works through', () => {
  it('keep neighbouring folders together until a part is full', () => {
    const parts = lintParts([
      { path: 'apps/api', files: 700 },
      { path: 'apps/console', files: 500 },
      { path: 'apps/portal', files: 100 },
      { path: 'packages/db', files: 1 },
    ]);

    expect(parts.slice(0, -1)).toEqual([
      ['apps/api'],
      ['apps/console', 'apps/portal'],
      ['packages/db'],
    ]);
  });

  it('end with the whole repository, less only the folders already in a part', () => {
    const parts = lintParts([
      { path: 'apps/api', files: 700 },
      { path: 'modules/empty', files: 0 },
    ]);

    expect(parts).toEqual([['apps/api'], ['.', '--ignore-pattern', 'apps/api/']]);
  });

  it('are the whole repository when there is nothing to share out', () => {
    expect(lintParts([])).toEqual([['.']]);
  });
});
