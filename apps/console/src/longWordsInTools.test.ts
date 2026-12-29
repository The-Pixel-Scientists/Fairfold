// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A table cell that wraps its text also has to break a word longer than the
// cell. Without that, a fund, a campaign, a project or a person whose name has
// one long unbroken word makes its column as wide as the word, and the
// amounts beside it leave the screen.

import { describe, expect, it } from 'vitest';

const screens = import.meta.glob<string>(
  '../../../modules/{funds,fundraising,membership,dca,volunteers,people}/src/**/*.tsx',
  { eager: true, query: '?raw', import: 'default' },
);

/** A class string, in quotes, that wraps its text. */
const WRAPPING = /(['"`])[^'"`\n]*\bwhitespace-normal\b[^'"`\n]*\1/g;

describe('the screens of the tools for running the organisation', () => {
  it('break a long unbroken word in every cell that wraps', () => {
    const files = Object.entries(screens).filter(([file]) => !file.endsWith('.test.tsx'));
    // An empty search would pass the check below.
    for (const one of [
      '/funds/src/console/FundsPage.tsx',
      '/fundraising/src/console/tables.tsx',
      '/membership/src/console/tables.tsx',
      '/dca/src/console/tables.tsx',
      '/volunteers/src/console/tables.tsx',
      '/people/src/console/tables.tsx',
    ]) {
      expect(files.some(([file]) => file.endsWith(one))).toBe(true);
    }
    const unbroken: string[] = [];
    for (const [file, source] of files) {
      for (const [classes] of source.matchAll(WRAPPING)) {
        if (!/\b(wrap-anywhere|break-all|break-words)\b|overflow-wrap:anywhere/.test(classes)) {
          unbroken.push(`${file}: ${classes}`);
        }
      }
    }
    expect(unbroken).toEqual([]);
  });

  it('give a cell that breaks words a least width, so a table short of room does not squeeze it to a letter a line', () => {
    const squeezed: string[] = [];
    for (const [file, source] of Object.entries(screens)) {
      if (file.endsWith('.test.tsx')) continue;
      for (const [classes] of source.matchAll(WRAPPING)) {
        if (/\bwrap-anywhere\b/.test(classes) && !/\bmin-w-/.test(classes)) {
          squeezed.push(`${file}: ${classes}`);
        }
      }
    }
    expect(squeezed).toEqual([]);
  });
});
