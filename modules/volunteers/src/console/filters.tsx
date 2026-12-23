// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Filters a list keeps in its address, so a filtered list can be bookmarked
// and reached again with Back. A name someone searches for is never one of
// them: it stays in the page and goes to the API in the request's body.

import { FormField, Select, useLocation, useNavigate } from '@pixel-scientists/ui';
import { useCallback, useId, useMemo } from 'react';

export type Filters = Readonly<Record<string, string>>;

/** The filters in the address, less any the page does not know, and how to change them. */
export function useFilters(
  known: Readonly<Record<string, (value: string) => boolean>>,
): readonly [Filters, (change: Filters) => void] {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const filters = useMemo(
    () =>
      Object.fromEntries(
        [...new URLSearchParams(search)].filter(([key, value]) => known[key]?.(value) === true),
      ),
    [search, known],
  );
  const change = useCallback(
    (next: Filters) => {
      const merged = Object.entries({ ...filters, ...next }).filter(([, value]) => value !== '');
      const query = new URLSearchParams(merged).toString();
      navigate(query === '' ? pathname : `${pathname}?${query}`);
    },
    [filters, navigate, pathname],
  );
  return [filters, change];
}

/** Whether a value is one of these, for `useFilters`. Define the map once, outside the page. */
export const oneOf =
  (values: readonly string[]) =>
  (value: string): boolean =>
    values.includes(value);

export const anId = (value: string): boolean => /^[0-9a-f-]{36}$/.test(value);

export const aDay = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

/** One drop-down that narrows a list. */
export function FilterSelect({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  /** The first option, which filters nothing, such as "Every role". */
  all: string;
  value: string | undefined;
  options: readonly Readonly<{ value: string; label: string }>[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <FormField id={id} label={label} className="min-w-48">
      <Select
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}
