// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { fellowshipsAddress } from './fellowships/words.ts';
import { votesAddress } from './votes/words.ts';

describe('the address of a filtered list', () => {
  it('leaves out a programme nobody chose, so that the filter beside it still counts', () => {
    expect(fellowshipsAddress({ programme: undefined, need: 'set_up' })).toBe(
      '/fellowships?need=set_up',
    );
    expect(votesAddress({ programme: undefined, need: 'links' })).toBe('/votes?need=links');
    expect(votesAddress({ programme: undefined })).toBe('/votes');
  });
});
