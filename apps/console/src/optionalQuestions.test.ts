// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A question that may be left out says so in one place: "(optional)" beside
// its name, which FormField adds with `optional`. A hint that opens with
// "Optional." says the same thing in a second way on the same form.

import { describe, expect, it } from 'vitest';

const screens = {
  ...import.meta.glob<string>('../../../modules/*/src/console/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  }),
  ...import.meta.glob<string>('./**/*.tsx', { eager: true, query: '?raw', import: 'default' }),
};

describe('the questions on staff screens', () => {
  it('say "(optional)" in the label, not "Optional." in the hint', () => {
    const files = Object.entries(screens).filter(([file]) => !file.endsWith('.test.tsx'));
    // An empty search would pass the check below.
    expect(files.length).toBeGreaterThan(300);
    expect(
      files.filter(([, text]) => /hint=\{?['"]Optional\b/.test(text)).map(([file]) => file),
    ).toEqual([]);
  });
});
