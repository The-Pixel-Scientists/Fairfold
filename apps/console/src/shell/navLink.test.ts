// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { navLinkClassName, sideLinkClassName, tabLinkClassName } from './navLink.ts';

describe('the marks on the current page', () => {
  // Forced colours (Windows High Contrast) paint no backgrounds, so the bar
  // beside the current page and the line under the current tab need the
  // text colour or they are lost.
  it('keeps the bar beside the current page in forced colours', () => {
    expect(navLinkClassName).toContain('aria-[current]:before:forced-mark');
    expect(sideLinkClassName).toContain('aria-[current]:before:forced-mark');
  });

  it('keeps the line under the current tab in forced colours', () => {
    expect(tabLinkClassName).toContain('aria-[current]:after:forced-mark');
  });
});
