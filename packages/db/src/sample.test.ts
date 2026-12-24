// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The draw behind audit samples (#210) and development reviews (#373) is the published method: anyone with
// the seed and the ids can repeat it with any SHA-256 tool.

import { describe, expect, it } from 'vitest';

import { drawSample, rankOf } from './sample.ts';

const ids = Array.from(
  { length: 40 },
  (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);

describe('the audit draw', () => {
  it('ranks a grant by the SHA-256 of the seed, a colon and its id', async () => {
    expect(await rankOf('fair-draw', '00000000-0000-4000-8000-000000000001')).toBe(
      'f6e1f50489e8f4108ce01756fda6f3f4aa36db30397a22447b3867a8e828008b',
    );
  });

  it('draws the same grants from the same seed, whatever order the pool comes in', async () => {
    const first = await drawSample('fair-draw', ids, 5);
    expect(first).toHaveLength(5);
    expect(new Set(first).size).toBe(5);
    expect(await drawSample('fair-draw', [...ids].reverse(), 5)).toEqual(first);
    expect(await drawSample('another-seed', ids, 5)).not.toEqual(first);
  });

  it('takes the lowest ranks first, and every grant when asked for more than the pool', async () => {
    const ranks = await Promise.all(ids.map(async (id) => [id, await rankOf('s', id)] as const));
    const lowest = [...ranks].sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([id]) => id);
    expect(await drawSample('s', ids, 3)).toEqual(lowest.slice(0, 3));
    expect(await drawSample('s', ids, 100)).toEqual(lowest);
  });
});
