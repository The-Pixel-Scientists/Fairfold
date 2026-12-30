// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { ClearList, clearListLabel } from './ClearList.tsx';

function List({ search }: { search: boolean }) {
  const [narrowed, setNarrowed] = useState(true);
  const clear = (
    <ClearList
      search={search}
      onClear={() => {
        setNarrowed(false);
      }}
    />
  );
  return (
    <main>
      <h1>Things</h1>
      <form role="search">
        {search && <input type="search" aria-label="Name" />}
        <select aria-label="Status">
          <option>Open</option>
        </select>
        {narrowed && clear}
      </form>
      {/* The empty list has the same control, and goes with it when the rows come back. */}
      {narrowed && <div data-testid="empty">{clear}</div>}
    </main>
  );
}

describe('ClearList', () => {
  it('names only what the list has, in the same words everywhere', () => {
    expect(clearListLabel(true, true)).toBe('Clear the search and filters');
    expect(clearListLabel(true, false)).toBe('Clear the search');
    expect(clearListLabel(false, true)).toBe('Clear the filters');
  });

  it('puts focus in the search box once the list is cleared, from the toolbar or the empty list', async () => {
    for (const at of [0, 1]) {
      const { unmount } = render(<List search />);
      const buttons = screen.getAllByRole('button', { name: 'Clear the search and filters' });
      await userEvent.click(buttons[at] as HTMLElement);

      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Name' }));
      });
      expect(screen.queryByRole('button', { name: 'Clear the search and filters' })).toBeNull();
      unmount();
    }
  });

  it('puts focus on the first filter where the list has no search', async () => {
    render(<List search={false} />);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Clear the filters' })[1] as HTMLElement,
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Status'));
    });
  });

  it("does not send a list with no search to another list's search box", async () => {
    render(
      <main>
        <input type="search" aria-label="Another list" />
        <List search={false} />
      </main>,
    );
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Clear the filters' })[1] as HTMLElement,
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Status'));
    });
  });
});
