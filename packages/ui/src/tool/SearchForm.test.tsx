// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { Router } from '../router/index.ts';
import { FilterSelect, oneOf, useFilters } from './filters.tsx';
import { SearchForm } from './SearchForm.tsx';

const known = { state: oneOf(['active', 'left']) };

function List() {
  const [filters, change] = useFilters(known);
  const [words, setWords] = useState('');
  return (
    <>
      <h1>Volunteers</h1>
      <SearchForm
        what="Volunteers"
        label="Name"
        onSearch={setWords}
        filters={filters}
        onFilters={change}
      >
        <FilterSelect
          label="Doing now"
          all="Everyone"
          value={filters.state}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'left', label: 'Left' },
          ]}
          onChange={(state) => {
            change({ state });
          }}
        />
      </SearchForm>
      <p>Searched for: {words === '' ? 'nothing' : words}</p>
    </>
  );
}

function show(path: string) {
  window.history.replaceState(null, '', path);
  render(<Router routes={[{ path: '/volunteers', title: 'Volunteers', component: List }]} />);
}

const clear = () => screen.queryByRole('button', { name: 'Clear the search and filters' });

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('the search over a list in a tool', () => {
  it('offers no way to clear while nothing is searched or filtered', async () => {
    show('/volunteers');
    await screen.findByRole('searchbox', { name: 'Name' });
    expect(clear()).toBeNull();
  });

  it('clears the filters in the address', async () => {
    show('/volunteers?state=left');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Clear the search and filters' }),
    );
    expect(window.location.search).toBe('');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Doing now' }).value).toBe('');
    expect(clear()).toBeNull();
  });

  it('clears the words searched for, and empties the box', async () => {
    show('/volunteers');
    const box = await screen.findByRole<HTMLInputElement>('searchbox', { name: 'Name' });
    await userEvent.type(box, 'zzzz{Enter}');
    expect(screen.getByText('Searched for: zzzz')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Clear the search and filters' }));
    expect(screen.getByText('Searched for: nothing')).toBeTruthy();
    expect(box.value).toBe('');
    expect(clear()).toBeNull();
  });

  it('stays as it was for a list that does not hand over its filters', async () => {
    window.history.replaceState(null, '', '/');
    render(<SearchForm what="Things" label="Name" onSearch={() => undefined} />);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Name' }), 'zzzz{Enter}');
    expect(clear()).toBeNull();
  });
});
