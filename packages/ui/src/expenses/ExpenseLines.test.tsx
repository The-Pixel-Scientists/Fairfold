// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { expenseLineAmount, expenseLineProblems, newExpenseLine } from './ExpenseLines.tsx';

const miles = { id: 'miles', name: 'Mileage', unit: 'mile', rateMinor: 45 };
const parking = { id: 'parking', name: 'Parking', unit: '', rateMinor: null };
const kinds = [miles, parking];
const line = (change: object) => ({ ...newExpenseLine('2026-12-01'), ...change });

describe('what an expense line comes to', () => {
  it.each([
    ['miles at the rate', line({ kindId: 'miles', quantity: '12' }), 540],
    ['miles not typed yet', line({ kindId: 'miles' }), null],
    ['part of a mile', line({ kindId: 'miles', quantity: '1.5' }), null],
    ['no miles', line({ kindId: 'miles', quantity: '0' }), null],
    [
      'what it cost',
      line({ kindId: 'parking', amount: { amountMinor: 820, currency: 'GBP' } }),
      820,
    ],
    ['words for an amount', line({ kindId: 'parking', amount: 'eight pounds' }), null],
    ['no kind chosen', line({ quantity: '12' }), null],
  ])('%s', (_, given, amount) => {
    expect(expenseLineAmount(given, kinds)).toBe(amount);
  });
});

describe('what is wrong with expense lines', () => {
  it('names the box each problem is in, by its place in the claim', () => {
    expect(
      expenseLineProblems(
        [
          line({ kindId: 'miles', quantity: '12' }),
          line({}),
          line({ kindId: 'miles', quantity: 'ten' }),
          line({ kindId: 'parking', amount: { amountMinor: 0, currency: 'GBP' } }),
          line({ kindId: 'parking', spentOn: '' }),
        ],
        kinds,
      ).map(({ field }) => field),
    ).toEqual(['items-1-kindId', 'items-2-quantity', 'items-3-amountMinor', 'items-4-spentOn']);
  });
});
