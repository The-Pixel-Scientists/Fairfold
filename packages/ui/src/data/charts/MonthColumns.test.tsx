// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { MonthColumns, roundTop } from './MonthColumns.tsx';

const format = (value: number) => `£${String(value)}`;

describe('MonthColumns', () => {
  it('rounds the top of the scale to 1, 2 or 5 of a power of ten', () => {
    expect([0, 3, 12, 180, 4_100, 99_000].map(roundTop)).toEqual([1, 5, 20, 200, 5_000, 100_000]);
  });

  it('makes each month a button that says its total when months can be picked', () => {
    const picked = vi.fn();
    render(
      <MonthColumns
        title="Still to pay"
        series={[
          { key: 'a', label: 'Liabilities', tone: 'info' },
          { key: 'b', label: 'Contingent', tone: 'warning' },
        ]}
        columns={[
          { month: '2027-04', values: { a: 30, b: 20 } },
          { month: '2027-05', values: { a: 0 } },
        ]}
        format={format}
        formatMonth={(month) => month}
        selected="2027-05"
        onSelect={picked}
        selectLabel="Show"
      />,
    );
    expect(screen.getByRole('figure', { name: 'Still to pay' })).toBeTruthy();
    const april = screen.getByRole('button', { name: 'Show 2027-04: £50' });
    expect(april.getAttribute('aria-pressed')).toBe('false');
    expect(
      screen.getByRole('button', { name: 'Show 2027-05: £0' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(april);
    expect(picked).toHaveBeenCalledWith('2027-04');
  });
});
