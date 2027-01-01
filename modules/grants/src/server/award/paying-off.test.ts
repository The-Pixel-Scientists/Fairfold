// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { payingOff } from './paying-off.ts';

const owed = (id: string, leftMinor: number, writeOffWaiting = false) => ({
  id,
  leftMinor,
  writeOffWaiting,
});

describe('payingOff', () => {
  it('pays off what is owed first, the first agreed first, in a part for each', () => {
    const both = [owed('first', 2_000), owed('second', 5_000)];
    expect(payingOff(1_500, both).parts).toEqual([{ owedId: 'first', amountMinor: 1_500 }]);
    expect(payingOff(3_000, both).parts).toEqual([
      { owedId: 'first', amountMinor: 2_000 },
      { owedId: 'second', amountMinor: 1_000 },
    ]);
    expect(payingOff(7_500, both).parts).toEqual([
      { owedId: 'first', amountMinor: 2_000 },
      { owedId: 'second', amountMinor: 5_000 },
      { owedId: null, amountMinor: 500 },
    ]);
  });

  it('is one repayment where nothing is owed, and leaves what waits for a write-off', () => {
    expect(payingOff(900, [])).toEqual({
      parts: [{ owedId: null, amountMinor: 900 }],
      heldMinor: 0,
    });
    expect(payingOff(900, [owed('held', 400, true)])).toEqual({
      parts: [{ owedId: null, amountMinor: 900 }],
      heldMinor: 400,
    });
  });
});
