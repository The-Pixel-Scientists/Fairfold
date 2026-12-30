// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { Button, ClearList, FormField, Input } from '../index.ts';
import type { Filters } from './filters.tsx';

/**
 * The search box over a list, with the list's filters beside it. The words
 * stay in the page: they are often someone's name, which never goes in an
 * address. Emptying the box shows the whole list again at once.
 */
export function SearchForm({
  what,
  label,
  hint,
  initial = '',
  onSearch,
  filters,
  onFilters,
  children,
}: {
  /** What the list holds, such as "Volunteers". */
  what: string;
  /** What to type, such as "Name or email". */
  label: string;
  hint?: string;
  /** The words the list is searched by already, where they are kept in the address. */
  initial?: string;
  onSearch: (words: string) => void;
  /**
   * The list's filters and how to change them, as `useFilters` gives them.
   * With both, a searched or filtered list offers "Clear the search and
   * filters" beside the search, so a list they have emptied has a way back.
   */
  filters?: Filters;
  onFilters?: (change: Filters) => void;
  /** The filters. */
  children?: ReactNode;
}) {
  const id = useId();
  const [typed, setTyped] = useState(initial);
  const [searched, setSearched] = useState(initial);
  const search = (words: string) => {
    setSearched(words);
    onSearch(words);
  };
  const filtered = filters !== undefined && Object.keys(filters).length > 0;
  return (
    <form
      role="search"
      aria-label={what}
      className="flex flex-wrap items-end gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        search(typed.trim());
      }}
    >
      {/* One line of their own on a phone, so the button is never beside a filter instead. */}
      <span className="flex w-full items-end gap-2 sm:w-auto">
        <FormField
          id={id}
          label={label}
          className="min-w-0 flex-1 sm:min-w-56"
          {...(hint === undefined ? {} : { hint })}
        >
          <Input
            type="search"
            autoComplete="off"
            maxLength={100}
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
              if (event.currentTarget.value === '') search('');
            }}
          />
        </FormField>
        <Button type="submit">Search</Button>
      </span>
      {children}
      {onFilters !== undefined && (searched !== '' || filtered) && (
        <ClearList
          search
          onClear={() => {
            setTyped('');
            search('');
            if (filtered) {
              onFilters(Object.fromEntries(Object.keys(filters).map((name) => [name, ''])));
            }
          }}
        />
      )}
    </form>
  );
}
