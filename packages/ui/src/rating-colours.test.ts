// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fills of a red, amber or green rating (tokens.css): 3:1 or more on the
// surface they are drawn on, in light and in dark. That they stay apart for
// the common kinds of colour blindness was checked when they were chosen,
// and each has a shape and a word of its own besides.

/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r = 0, g = 0, b = 0] = [value >> 16, (value >> 8) & 255, value & 255].map((part) => {
    const scaled = part / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

/** A token's values as written: the light one, then the dark one. */
const surfaces = [...css.matchAll(/--color-surface: (#\w{6});/g)].map(([, hex]) => hex ?? '');
const fills = [...css.matchAll(/--rating-(red|amber|green): (#\w{6});/g)].map(
  ([, name, hex = ''], index) => ({ name, hex, scheme: index < 3 ? 0 : 1 }),
);

describe('the rating colours', () => {
  it('are three in light and three in dark', () => {
    expect(surfaces).toHaveLength(2);
    expect(fills.map(({ name }) => name)).toEqual([
      'red',
      'amber',
      'green',
      'red',
      'amber',
      'green',
    ]);
  });

  it.each(fills)('$name, $hex: 3:1 or more on its surface', ({ hex, scheme }) => {
    expect(contrast(hex, surfaces[scheme] ?? '')).toBeGreaterThanOrEqual(3);
  });
});
