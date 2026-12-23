// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { grantsSearch, grantSortOf, sortedBy } from './GrantsPage.tsx';

describe("the register's order in its address (#417)", () => {
  it('shows the usual order without one, and each sort its usual way', () => {
    expect(grantSortOf({})).toEqual({ key: 'next_payment', direction: 'ascending' });
    expect(grantSortOf({ sort: 'decided' })).toEqual({ key: 'decided', direction: 'descending' });
  });

  it('writes only what differs from the usual, keeps the filters and drops the page', () => {
    const search = (key: string, direction: 'ascending' | 'descending') =>
      grantsSearch(sortedBy({ status: 'live', page: '3' }, { key, direction }));
    expect(search('awarded', 'descending')).toBe('?status=live&sort=awarded');
    expect(search('awarded', 'ascending')).toBe('?status=live&sort=awarded&dir=asc');
    expect(search('next_payment', 'ascending')).toBe('?status=live');
    expect(search('next_payment', 'descending')).toBe('?status=live&sort=next_payment&dir=desc');
  });
});
