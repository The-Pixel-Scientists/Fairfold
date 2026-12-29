// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { BudgetLine, BudgetMove } from '../../contracts/index.ts';
import { moveMoney } from './make.ts';

const line = (category: string, change: Partial<BudgetLine> = {}): BudgetLine => ({
  id: category,
  category,
  year: 2027,
  quarter: null,
  plannedMinor: 100_000,
  contractedMinor: null,
  actualMinor: null,
  ...change,
});

const named = (category: string, quarter: number | null = null) => ({
  category,
  year: 2027,
  quarter,
});

const move = (from: string, to: string, amountMinor: number): BudgetMove => ({
  from: named(from),
  to: named(to),
  amountMinor,
});

const amounts = (lines: ReturnType<typeof moveMoney>) =>
  typeof lines === 'string'
    ? lines
    : lines.map(({ plannedMinor, contractedMinor }) => [plannedMinor, contractedMinor]);

describe('moveMoney', () => {
  it('takes from one line and gives to another, whatever case the names were written in', () => {
    const lines = [line('Equipment'), line('Staff')];
    expect(amounts(moveMoney(lines, [move('equipment', 'Staff', 60_000)]))).toEqual([
      [40_000, null],
      [160_000, null],
    ]);
  });

  it('moves the contracted amount where there is one, and leaves the plan as it was', () => {
    const lines = [line('Equipment', { contractedMinor: 90_000 }), line('Staff')];
    expect(amounts(moveMoney(lines, [move('Equipment', 'Staff', 90_000)]))).toEqual([
      [100_000, 0],
      [190_000, null],
    ]);
  });

  it('never takes what has been spent', () => {
    const lines = [line('Equipment', { actualMinor: 70_000 }), line('Staff')];
    expect(moveMoney(lines, [move('Equipment', 'Staff', 30_001)])).toBe('short');
    expect(amounts(moveMoney(lines, [move('Equipment', 'Staff', 30_000)]))).toEqual([
      [70_000, null],
      [130_000, null],
    ]);
  });

  it('makes each move on the budget the one before it left', () => {
    const lines = [line('Equipment'), line('Staff'), line('Travel', { plannedMinor: 0 })];
    expect(
      amounts(
        moveMoney(lines, [move('Equipment', 'Travel', 50_000), move('Travel', 'Staff', 50_000)]),
      ),
    ).toEqual([
      [50_000, null],
      [150_000, null],
      [0, null],
    ]);
    expect(
      moveMoney(lines, [move('Equipment', 'Staff', 60_000), move('Equipment', 'Travel', 60_000)]),
    ).toBe('short');
  });

  it('refuses a line that is no longer there, or is of another quarter', () => {
    const lines = [line('Equipment', { quarter: 2 }), line('Staff')];
    expect(moveMoney(lines, [move('Equipment', 'Staff', 1)])).toBe('gone');
    expect(moveMoney(lines, [move('Staff', 'Travel', 1)])).toBe('gone');
  });
});
