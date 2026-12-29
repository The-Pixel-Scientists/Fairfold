// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { UnreadRows } from './from-file.tsx';

afterEach(cleanup);

const rows = (many: number) =>
  Array.from({ length: many }, (_, index) => ({
    line: index + 2,
    why: `Row ${String(index + 2)} has no amount.`,
  }));

it('names every row it could not read, the first twenty in view and the rest to open', () => {
  render(<UnreadRows rows={rows(23)} byHand="record them by hand" />);
  expect(screen.getByText('23 rows we could not read')).toBeTruthy();
  expect(screen.getByText(/^Line 21:/).closest('details')).toBeNull();
  const rest = screen.getByText('and 3 more').closest('details');
  expect(rest?.open).toBe(false);
  expect(screen.getByText(/^Line 24:/).closest('details')).toBe(rest);
  expect(rest?.querySelectorAll('li')).toHaveLength(3);
});

it('names a row as the page asks, where its table of rows says row', () => {
  render(<UnreadRows rows={rows(2)} byHand="add them by hand" called="Row" />);
  expect(screen.getByText(/^Row 2:/)).toBeTruthy();
  expect(screen.queryByText(/^Line/)).toBeNull();
});

it('shows nothing where every row was read', () => {
  const { container } = render(<UnreadRows rows={[]} byHand="record them by hand" />);
  expect(container.textContent).toBe('');
});
