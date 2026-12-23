// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { paceOf } from './awards.ts';

describe('how fast each budget line is spent', () => {
  const lines = [420_000, 250_000, 180_000];
  const spentOf = (pace: readonly number[]) =>
    lines.reduce((sum, line, index) => sum + line * (pace[index] ?? 0), 0);

  it('differs from line to line and still comes to the share of the whole', () => {
    for (const spent of [0.15, 0.45, 0.6]) {
      const pace = paceOf(lines, spent);
      expect(new Set(pace).size).toBe(lines.length);
      expect(spentOf(pace) / 850_000).toBeCloseTo(spent, 5);
    }
  });

  it('never spends more than a line holds, and spends nothing of nothing', () => {
    for (const share of paceOf(lines, 0.95)) expect(share).toBeLessThanOrEqual(1);
    expect(paceOf([], 0.5)).toEqual([]);
    expect(paceOf([0, 0], 0.5)).toEqual([0, 0]);
  });
});
