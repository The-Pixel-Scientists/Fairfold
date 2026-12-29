// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For a list the server searches, filters and pages, so it copes with any
// number of rows. What is asked for is the page's address, so it can be
// shared, and going back returns to it.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { Button } from '../Button.tsx';
import { FormField, Input, Select } from '../FormField.tsx';
import { Link, useLocation, useNavigate } from '../router/index.ts';

export interface PagedList {
  /** The filter or search the address holds under `name`, or nothing. */
  value: (name: string) => string;
  /** Changes some of what is asked for, and goes back to the first page. */
  change: (values: Readonly<Record<string, string>>) => void;
  /** The address of a page of the same list. */
  pageHref: (page: number) => string;
  /** The address's search, to load by. */
  key: string;
}

/** What a paged list was asked for, read from the page's address. */
export function usePagedList(): PagedList {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const address = (edit: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(search);
    edit(params);
    const text = params.toString();
    return text === '' ? pathname : `${pathname}?${text}`;
  };
  return {
    value: (name) => new URLSearchParams(search).get(name) ?? '',
    change(values) {
      navigate(
        address((params) => {
          params.delete('page');
          for (const [name, value] of Object.entries(values)) {
            if (value === '') params.delete(name);
            else params.set(name, value);
          }
        }),
      );
    },
    pageHref: (page) =>
      address((params) => {
        if (page === 1) params.delete('page');
        else params.set('page', String(page));
      }),
    key: search,
  };
}

export interface PagedFilter {
  /** Its name in the address. */
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
  /** The option shown when the address names none. Defaults to the first. */
  initial?: string;
  /**
   * True for a choice of order, such as "Order by". It changes how the list
   * is arranged, not what is in it, so it is not something to clear.
   */
  order?: boolean;
}

/** By convention, the option of a filter that lists everything, when that is not the one a page opens on. */
const EVERYTHING = 'all';

/**
 * The filters that are leaving rows out: set to something other than what the
 * page opens on, and other than "everything". A menu link may open a list on
 * everything (`?show=all`), which narrows nothing.
 */
function narrowing(list: PagedList, filters: readonly PagedFilter[]): PagedFilter[] {
  return filters.filter((filter) => {
    if (filter.order === true) return false;
    const value = list.value(filter.name);
    const first = filter.initial ?? filter.options[0]?.value ?? '';
    return value !== '' && value !== first && value !== EVERYTHING;
  });
}

/** What the link that clears is called: only what this list has. */
function clearLabel(search: boolean, filters: boolean): string {
  if (search && filters) return 'Clear the search and filters';
  return search ? 'Clear the search' : 'Clear the filters';
}

export interface PagedToolbarProps {
  list: PagedList;
  /** The search box, by its label, such as "Fund name or code". Left out, there is none. */
  search?: string;
  filters?: readonly PagedFilter[];
  /** What is found, such as "38 funds". It is read out when it changes. */
  found: string;
  children?: ReactNode;
}

/** The search box and filters over a paged list. A filter works as it is chosen; a search when it is sent. */
export function PagedToolbar({ list, search, filters = [], found, children }: PagedToolbarProps) {
  const id = useId();
  const q = list.value('q');
  const narrowed = narrowing(list, filters);
  const searched = search !== undefined && q !== '';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {search !== undefined && (
          <form
            key={q}
            role="search"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const typed = new FormData(event.currentTarget).get('q');
              list.change({ q: typeof typed === 'string' ? typed.trim() : '' });
            }}
          >
            <FormField id={`${id}-q`} label={search} className="w-64 max-w-full">
              <Input name="q" type="search" maxLength={100} defaultValue={q} />
            </FormField>
            <Button type="submit">Search</Button>
          </form>
        )}
        {filters.map((filter) => {
          const first = filter.initial ?? filter.options[0]?.value ?? '';
          return (
            <FormField
              key={filter.name}
              id={`${id}-${filter.name}`}
              label={filter.label}
              className="w-60 max-w-full"
            >
              <Select
                value={list.value(filter.name) || first}
                onChange={(event) => {
                  const { value } = event.currentTarget;
                  list.change({ [filter.name]: value === first ? '' : value });
                }}
              >
                {filter.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>
          );
        })}
        {children}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-body text-muted" role="status">
          {found}
        </p>
        {/* A search or filter that leaves the list empty needs a way back that is on the page. */}
        {(searched || narrowed.length > 0) && (
          <Button
            variant="quiet"
            onClick={() => {
              list.change({
                q: '',
                ...Object.fromEntries(narrowed.map((filter) => [filter.name, ''])),
              });
            }}
          >
            {clearLabel(
              search !== undefined,
              filters.some((filter) => filter.order !== true),
            )}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Links to the pages either side of a paged list. Nothing while one page holds it all. */
export function Pager({
  list,
  page,
  pageSize,
  total,
  label,
}: {
  list: PagedList;
  page: number;
  pageSize: number;
  total: number;
  /** Names the links for a screen reader, such as "Pages of funds". */
  label: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1 && page === 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-4 text-body">
      {page > 1 && <Link to={list.pageHref(Math.min(page - 1, pages))}>Previous page</Link>}
      <span className="text-muted">
        Page {formatNumber(page)} of {formatNumber(pages)}
      </span>
      {page < pages && <Link to={list.pageHref(page + 1)}>Next page</Link>}
    </nav>
  );
}
