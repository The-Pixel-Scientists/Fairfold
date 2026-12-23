// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { Facts } from '../contracts/index.ts';
import { csvOf } from './csv.ts';

const total = { grants: 5, amountMinor: 1_000_000, ownGrants: 3, ownAmountMinor: 500_000 };
const facts: Facts = {
  by: 'place',
  rows: [{ key: 'E12000001', label: 'North East', ...total }],
  moreRows: 0,
  total,
  currency: 'GBP',
  from: { year: 2025, name: '2025/26' },
  to: { year: 2026, name: '2026/27' },
  otherCurrency: 2,
  ownOtherCurrency: 1,
  hasOwn: true,
  credits: [],
};
const OTHERS = "2 of others' grants are in other currencies: counted, but not in the amounts.";
const OURS = '1 of your grants are in other currencies: counted, but not in the amounts.';

describe('csvOf', () => {
  it('says whose grants are counted and left out of the money', () => {
    const { csv } = csvOf(facts);
    expect(csv).toContain('North East,5,10000,3,5000');
    expect(csv).toContain(OTHERS);
    expect(csv).toContain(OURS);
  });

  it('says nothing of your own where the file has no column for them', () => {
    for (const change of [{ by: 'funder' }, { hasOwn: false }, { ownOtherCurrency: 0 }] as const) {
      expect(csvOf({ ...facts, ...change }).csv).not.toContain('your grants');
    }
  });
});
