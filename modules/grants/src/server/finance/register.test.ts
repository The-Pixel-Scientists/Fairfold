// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { GrantRow } from '../../contracts/index.ts';
import { financialYearOf, inOrder } from './register.ts';

describe("the funder's financial year (#347)", () => {
  it('runs from the first day of its first month to the last day before it comes round again', () => {
    expect(financialYearOf('2026-12-21', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(financialYearOf('2027-03-31', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(financialYearOf('2027-04-01', 4)).toEqual({ from: '2027-04-01', to: '2028-03-31' });
    expect(financialYearOf('2027-06-01', 1)).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(financialYearOf('2028-01-15', 3)).toEqual({ from: '2027-03-01', to: '2028-02-29' });
    expect(financialYearOf('2026-12-01', 12)).toEqual({ from: '2026-12-01', to: '2027-11-30' });
  });
});

describe("the register's order (#417)", () => {
  const grant = (id: string, change: Partial<GrantRow>) => ({
    row: {
      id,
      organisation: { id, name: id },
      status: 'live',
      awardMinor: 0,
      paidMinor: 0,
      nextPayment: null,
      nextReport: null,
      officer: null,
      decidedAt: '2026-04-01T00:00:00.000Z',
      ...change,
    } as GrantRow,
  });
  const grants = [
    grant('a', { status: 'closed', awardMinor: 200, decidedAt: '2026-06-01T00:00:00.000Z' }),
    grant('b', { awardMinor: 1000, nextPayment: { dueOn: '2027-03-01', amountMinor: 1 } }),
    grant('c', { awardMinor: 200, nextPayment: { dueOn: '2027-01-01', amountMinor: 1 } }),
  ];
  const ids = (query: Parameters<typeof inOrder>[0]) =>
    [...grants].sort(inOrder(query)).map(({ row }) => row.id);

  it('is the next payment due first, with none due last whichever way it runs', () => {
    expect(ids({})).toEqual(['c', 'b', 'a']);
    expect(ids({ sort: 'next_payment', dir: 'desc' })).toEqual(['b', 'c', 'a']);
  });

  it('runs each sort its usual way unless told, and settles a tie by id', () => {
    expect(ids({ sort: 'awarded' })).toEqual(['b', 'a', 'c']);
    expect(ids({ sort: 'awarded', dir: 'asc' })).toEqual(['a', 'c', 'b']);
    expect(ids({ sort: 'decided' })).toEqual(['a', 'b', 'c']);
    expect(ids({ sort: 'organisation' })).toEqual(['a', 'b', 'c']);
    expect(ids({ sort: 'status' })).toEqual(['b', 'c', 'a']);
  });
});
