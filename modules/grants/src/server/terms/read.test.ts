// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { budgetRows, firstDue, mayEnterOriginal, paymentRows } from './read.ts';

const original = {
  fixedAt: new Date('2027-01-10T09:00:00Z'),
  because: 'agreement',
  startsOn: null,
  endsOn: null,
  datesByHand: false,
  payments: null,
  budget: null,
} as const;

describe('payments first agreed, agreed now and paid (ADR 0098)', () => {
  const first = [
    { id: 'a', dueOn: '2027-02-01', amountMinor: 100 },
    { id: 'b', dueOn: '2027-06-01', amountMinor: 200 },
  ];

  it('puts a moved payment beside what it was, and what was paid beside both', () => {
    expect(
      paymentRows(first, [
        { id: 'a', dueOn: '2027-02-01', amountMinor: 100, paidOn: '2027-02-03' },
        { id: 'b', dueOn: '2027-09-01', amountMinor: 150, paidOn: null },
      ]),
    ).toEqual([
      {
        id: 'a',
        original: { dueOn: '2027-02-01', amountMinor: 100 },
        agreed: { dueOn: '2027-02-01', amountMinor: 100 },
        actual: { paidOn: '2027-02-03', amountMinor: 100 },
      },
      {
        id: 'b',
        original: { dueOn: '2027-06-01', amountMinor: 200 },
        agreed: { dueOn: '2027-09-01', amountMinor: 150 },
        actual: null,
      },
    ]);
  });

  it('keeps a payment taken out since, in its place, and shows one added since with no original', () => {
    const rows = paymentRows(first, [
      { id: 'c', dueOn: '2027-12-01', amountMinor: 50, paidOn: null },
      { id: 'a', dueOn: '2027-02-01', amountMinor: 100, paidOn: null },
    ]);
    expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(rows[1]).toMatchObject({ agreed: null, original: { amountMinor: 200 } });
    expect(rows[2]).toMatchObject({ original: null, agreed: { amountMinor: 50 } });
  });
});

describe('the budget first agreed, agreed now and spent', () => {
  it('adds a category up over its periods and keeps one taken out since', () => {
    expect(
      budgetRows(
        [
          { category: 'Staff', year: 2027, quarter: 1, amountMinor: 100 },
          { category: 'Staff', year: 2027, quarter: 2, amountMinor: 100 },
          { category: 'Travel', year: 2027, quarter: null, amountMinor: 40 },
        ],
        [
          { category: 'Staff', plannedMinor: 100, contractedMinor: 120, actualMinor: 90 },
          { category: 'Staff', plannedMinor: 110, contractedMinor: null, actualMinor: null },
          { category: 'Venue', plannedMinor: 10, contractedMinor: null, actualMinor: null },
        ],
      ),
    ).toEqual([
      { category: 'Staff', originalMinor: 200, agreedMinor: 230, actualMinor: 90 },
      { category: 'Venue', originalMinor: null, agreedMinor: 10, actualMinor: null },
      { category: 'Travel', originalMinor: 40, agreedMinor: null, actualMinor: null },
    ]);
  });
});

describe('the day a report was first due', () => {
  const fixedAt = new Date('2027-01-10T09:00:00Z');
  const moves = [
    { from: '2027-04-01', at: new Date('2027-03-01T00:00:00Z') },
    { from: '2027-03-01', at: new Date('2027-02-01T00:00:00Z') },
    { from: '2027-02-15', at: new Date('2027-01-05T00:00:00Z') },
  ];

  it('is where its first move after the agreement took it from, not a move while it was being drawn up', () => {
    expect(firstDue('2027-05-01', moves, fixedAt)).toBe('2027-03-01');
  });

  it('is its due date when it has not moved, and is not final before anything is agreed', () => {
    expect(firstDue('2027-05-01', [], fixedAt)).toBe('2027-05-01');
    expect(firstDue('2027-05-01', moves, null)).toBeNull();
  });
});

describe('entering the first dates by hand', () => {
  it('is for a grant whose dates nobody recorded, and corrects only what was entered that way', () => {
    expect(mayEnterOriginal(null)).toBe(false);
    expect(mayEnterOriginal(original)).toBe(true);
    expect(mayEnterOriginal({ ...original, endsOn: '2028-01-01' })).toBe(false);
    expect(mayEnterOriginal({ ...original, endsOn: '2028-01-01', datesByHand: true })).toBe(true);
  });
});
