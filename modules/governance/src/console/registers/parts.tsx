// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the registers' lists and forms share (#394): filters kept in the
// address, pages of a list, a labelled box of each kind, and what needs
// doing as notices that open the list on it.

import {
  Button,
  FormField,
  Input,
  Link,
  Notice,
  Select,
  Tag,
  Textarea,
  useNavigate,
} from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';
import type { NoticeTone, TagTone, UseSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { riskBandLabels } from '../../contracts/index.ts';
import type { Named, RiskBand } from '../../contracts/index.ts';
import { addressOf } from '../paths.ts';

export type Query = Readonly<Record<string, string | undefined>>;

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

export const bandTones: Readonly<Record<RiskBand, TagTone>> = {
  high: 'danger',
  medium: 'warning',
  low: 'success',
};

export const BandTag = ({ band, score }: { band: RiskBand; score: number }) => (
  <Tag tone={bandTones[band]}>
    {riskBandLabels[band]}, {score}
  </Tag>
);

/** Search and filters. Choosing one starts again from the first page. */
export function Filters({
  path,
  query,
  searchLabel,
  choices,
}: {
  path: string;
  query: Query;
  searchLabel: string;
  choices: readonly {
    readonly key: string;
    readonly label: string;
    /** What the list shows with nothing chosen, such as "Every category". */
    readonly all: string;
    readonly options: readonly (readonly [value: string, label: string])[];
  }[];
}) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(query['search'] ?? '');
  // The words follow the address, so a search cleared from elsewhere on the page empties the box too.
  const [searched, setSearched] = useState(query['search'] ?? '');
  if (searched !== (query['search'] ?? '')) {
    setSearched(query['search'] ?? '');
    setTyped(query['search'] ?? '');
  }
  const go = (change: Query) => {
    navigate(addressOf(path, { ...query, page: undefined, ...change }));
  };
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <form
        role="search"
        className="flex max-w-full min-w-0 items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          go({ search: typed.trim() });
        }}
      >
        <FormField id="filter-search" label={searchLabel} className="w-60 min-w-0">
          <Input
            type="search"
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      {choices
        .filter(({ options }) => options.length > 0)
        .map(({ key, label, all, options }) => (
          <FormField key={key} id={`filter-${key}`} label={label} className="w-48">
            <Select
              value={query[key] ?? ''}
              onChange={(event) => {
                go({ [key]: event.currentTarget.value });
              }}
            >
              <option value="">{all}</option>
              {options.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          </FormField>
        ))}
    </div>
  );
}

export function Pager({
  path,
  query,
  list,
  what,
}: {
  path: string;
  query: Query;
  list: { readonly page: number; readonly pages: number };
  what: string;
}) {
  if (list.pages <= 1) return null;
  const to = (page: number) => addressOf(path, { ...query, page: String(page) });
  return (
    <nav aria-label={`Pages of ${what}`} className="flex flex-wrap items-center gap-4 text-body">
      {list.page > 1 && <Link to={to(list.page - 1)}>Previous page</Link>}
      <span className="text-muted">
        Page {list.page} of {list.pages}
      </span>
      {list.page < list.pages && <Link to={to(list.page + 1)}>Next page</Link>}
    </nav>
  );
}

/** What needs doing, each opening the list on it. Says so when there is nothing. */
export function Needs({
  items,
}: {
  items: readonly {
    readonly key: string;
    readonly count: number;
    readonly title: string;
    readonly detail: string;
    readonly to: string;
    readonly tone?: NoticeTone;
  }[];
}) {
  const waiting = items.filter(({ count }) => count > 0);
  return (
    <section aria-labelledby="needs-doing" className="flex flex-col gap-3">
      <h2 id="needs-doing" className="text-lg font-semibold tracking-tight text-ink">
        What needs doing
      </h2>
      {waiting.length === 0 ? (
        <p className="text-body text-muted">Nothing is waiting.</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {waiting.map(({ key, count, title, detail, to, tone = 'warning' }) => (
            <li key={key}>
              <Notice
                tone={tone}
                title={title}
                action={
                  <Link to={to}>
                    Show {count === 1 ? 'it' : 'them'}
                    <span className="sr-only"> ({title})</span>
                  </Link>
                }
              >
                {detail}
              </Notice>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface BoxProps {
  readonly form: UseSubmit;
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly optional?: boolean;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

const boxOf = ({ form, id, label, hint, optional }: BoxProps) => ({
  id,
  label,
  error: form.errorFor(id),
  ...(hint === undefined ? {} : { hint }),
  ...(optional === undefined ? {} : { optional }),
});

/** A line of text, with suggestions where a list is given. */
export function TextBox(props: BoxProps & { suggestions?: readonly string[] }) {
  const { id, value, onChange, suggestions } = props;
  return (
    <>
      <FormField {...boxOf(props)}>
        <Input
          {...(suggestions === undefined ? {} : { list: `${id}-suggestions` })}
          value={value}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      </FormField>
      {suggestions !== undefined && (
        <datalist id={`${id}-suggestions`}>
          {suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      )}
    </>
  );
}

export function TextArea(props: BoxProps & { rows?: number }) {
  return (
    <FormField {...boxOf(props)}>
      <Textarea
        rows={props.rows ?? 3}
        value={props.value}
        onChange={(event) => {
          props.onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

export function DayBox(props: BoxProps) {
  return (
    <FormField {...boxOf(props)}>
      <Input
        type="date"
        value={props.value}
        onChange={(event) => {
          props.onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

export function PickBox(
  props: BoxProps & {
    /** What an empty choice says; leave it out where one must be chosen. */
    none?: string;
    options: readonly (readonly [value: string, label: string])[];
  },
) {
  return (
    <FormField {...boxOf(props)}>
      <Select
        value={props.value}
        onChange={(event) => {
          props.onChange(event.currentTarget.value);
        }}
      >
        {props.none !== undefined && <option value="">{props.none}</option>}
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

/** Names as options, keeping one already chosen that is no longer offered. */
export function namedOptions(
  offered: readonly Named[],
  chosen: Named | null = null,
): (readonly [string, string])[] {
  const missing = chosen !== null && !offered.some(({ id }) => id === chosen.id) ? [chosen] : [];
  return [...missing, ...offered].map(({ id, name }) => [id, name] as const);
}

/** A list of the organisation's own words as options, keeping one no longer on it. */
export const wordOptions = (words: readonly string[], chosen = ''): (readonly [string, string])[] =>
  [...new Set([...words, ...(chosen === '' ? [] : [chosen])])].map((word) => [word, word] as const);

/** An empty box is no value. */
export const orNull = (value: string): string | null => (value === '' ? null : value);
