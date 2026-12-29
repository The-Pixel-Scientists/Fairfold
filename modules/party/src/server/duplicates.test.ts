// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';

import { rankMatches, type Match } from './duplicates.ts';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

describe('rankMatches', () => {
  it('puts the record with the very same name before one that only reads like it', () => {
    // "St Mary’s Hall" in a file, where the records hold St Mark’s Hall (A) and St Mary’s Hall (B).
    const matches: Match[] = [
      [A, 'name', 0.7],
      [A, 'name_and_postcode', 0.7],
      [B, 'name', 1],
      [B, 'name_and_postcode', 1],
    ];
    expect(rankMatches(matches).map(({ partyId }) => partyId)).toEqual([B, A]);
  });

  it('still puts the stronger reason first, however close a name is', () => {
    const matches: Match[] = [
      [B, 'name', 1],
      [A, 'email'],
      [C, 'name_and_postcode', 0.45],
    ];
    expect(rankMatches(matches).map(({ partyId }) => partyId)).toEqual([A, C, B]);
  });

  it('keeps one order for records alike for the same reason and as close', () => {
    const matches: Match[] = [
      [C, 'name', 0.8],
      [A, 'name', 0.8],
      [B, 'name'],
    ];
    expect(rankMatches(matches)).toEqual([
      { partyId: A, signals: ['name'] },
      { partyId: C, signals: ['name'] },
      { partyId: B, signals: ['name'] },
    ]);
  });
});
