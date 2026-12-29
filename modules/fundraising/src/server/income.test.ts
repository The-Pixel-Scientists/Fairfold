// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { sharedClaim, type ClaimedFund } from './income.ts';

const fund = (fundId: string | null, donationsMinor: number, taxBackMinor = 0): ClaimedFund => ({
  fundId,
  donationsMinor,
  taxBackMinor,
});

const net = (parts: ReturnType<typeof sharedClaim>) =>
  parts.reduce((sum, part) => sum + (part.out ? -part.amountMinor : part.amountMinor), 0);

describe('what HMRC pays on a claim', () => {
  it('goes to each fund as the gifts did', () => {
    expect(sharedClaim(2500, [fund('coast', 6000), fund(null, 4000)])).toEqual([
      { fundId: 'coast', amountMinor: 1500, out: false },
      { fundId: null, amountMinor: 1000, out: false },
    ]);
  });

  it('adds up to what arrived, to the penny, though it is not what was claimed', () => {
    const parts = sharedClaim(1000, [fund('a', 3333), fund('b', 3333), fund('c', 3334)]);
    expect(parts.map((part) => part.amountMinor).toSorted()).toEqual([333, 333, 334]);
    expect(net(parts)).toBe(1000);
  });

  it('takes tax given back from the fund the gift was for', () => {
    // 100.00 of tax was claimed, less 5.00 on a gift since paid back.
    const parts = sharedClaim(9500, [fund('coast', 40000), fund('hall', 0, 500)]);
    expect(parts).toEqual([
      { fundId: 'coast', amountMinor: 10000, out: false },
      { fundId: 'hall', amountMinor: 500, out: true },
    ]);
    expect(net(parts)).toBe(9500);
  });

  it('follows no fund where the claim has no gifts of its own', () => {
    expect(sharedClaim(0, [fund('hall', 0, 500)])).toEqual([]);
    expect(sharedClaim(300, [])).toEqual([{ fundId: null, amountMinor: 300, out: false }]);
  });
});
