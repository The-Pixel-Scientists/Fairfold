// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { AUDIT_LIST, changedLines } from './changed-lines.ts';

interface Line {
  readonly id: string;
  readonly due: string;
  readonly amount: number;
  readonly paid: string | null;
}

const line = (id: string, amount: number, due = '2027-01-30'): Line => ({
  id,
  due,
  amount,
  paid: null,
});

const changes = (before: Line[], after: Line[]) =>
  changedLines({
    before,
    after,
    keyOf: ({ id }) => id,
    count: 'id',
    names: { due: ({ due }) => due },
    columns: { amount: ({ amount }) => amount, paid: ({ paid }) => paid },
  });

describe('the changed lines of a list saved as a whole (#1071)', () => {
  it('says what each line that changed was and is, and leaves out the rest', () => {
    expect(
      changes(
        [line('a', 1), line('b', 310_000), line('c', 5)],
        [line('b', 300_000, '2027-03-02'), line('a', 1), line('d', 7)],
      ),
    ).toEqual([
      {
        id: { before: 3, after: 3 },
        due: {
          before: ['2027-01-30', '2027-01-30', null],
          after: ['2027-03-02', null, '2027-01-30'],
        },
        amount: { before: [310_000, 5, null], after: [300_000, null, 7] },
      },
    ]);
  });

  it('takes another event for more lines than one list holds', () => {
    const many = Array.from({ length: AUDIT_LIST + 1 }, (_, index) => line(String(index), index));
    const events = changes([], many);
    expect(events).toHaveLength(2);
    expect(events[1]?.['amount']).toEqual({ before: [null], after: [AUDIT_LIST] });
  });

  it('still has one event where only the order changed', () => {
    expect(changes([line('a', 1), line('b', 2)], [line('b', 2), line('a', 1)])).toEqual([
      { id: { before: 2, after: 2 } },
    ]);
  });
});
