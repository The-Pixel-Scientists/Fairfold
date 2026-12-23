// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { askOf, moved, problemWith } from './choices.ts';
import type { Rules } from './choices.ts';

const options = [
  { id: 'a', title: 'A', summary: '', costMinor: 300_000, goesForward: null },
  { id: 'b', title: 'B', summary: '', costMinor: 250_000, goesForward: null },
  { id: 'c', title: 'C', summary: '', costMinor: 100_000, goesForward: null },
];
const vote = (change: Partial<Rules>): Rules => ({
  kind: 'several',
  maxChoices: 2,
  budgetMinor: null,
  currency: 'GBP',
  options,
  ...change,
});

describe('a ballot on the voting page', () => {
  it('needs a choice, and no more than the vote allows', () => {
    expect(problemWith(vote({}), [])).toBe('Make a choice first.');
    expect(problemWith(vote({}), ['a', 'b'])).toBeNull();
    expect(problemWith(vote({}), ['a', 'b', 'c'])).toBe(
      'You have chosen 3. Take off 1 so that you have 2 or fewer.',
    );
  });

  it('has to fit inside a shared budget', () => {
    const budget = vote({ kind: 'budget', maxChoices: null, budgetMinor: 500_000 });
    expect(problemWith(budget, ['a', 'c'])).toBeNull();
    expect(problemWith(budget, ['a', 'b'])).toBe(
      'Your choices come to £500 more than the budget. Take one off.',
    );
    expect(askOf(budget)).toBe('Choose any that fit inside £5,000.');
  });

  it('keeps the voter’s order, and moves one at a time', () => {
    expect(moved(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moved(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
  });
});
