// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One toolkit for every register in the console (issue 174): search, filters,
// sortable headings, pages and a CSV download, the same on every list. The
// state lives in the address, so a filtered list can be bookmarked, shared
// and reached again with Back. The rows are the ones the page already
// loaded: filtering, sorting and paging happen here, and the CSV holds the
// rows that match, never more than the member could see.
//
// A download is recorded before the file is saved (POST /console/list-downloads),
// with the list's key, the row count and the filters chosen. Search text is
// never sent: it may be a person's name.

import { call } from '@pixel-scientists/domain/api';
import {
  LANGUAGE,
  searchKey,
  formatNumber,
  csvDay,
  csvText,
  recordedFilter,
  recordListDownload,
  type CsvCell,
} from '@pixel-scientists/domain/platform';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '../../Button.tsx';
import { FormField, Input, Select } from '../../FormField.tsx';
import { useLocation, useNavigate } from '../../router/context.ts';
import { useCan, useTenantTimeZone } from '../../session/SessionProvider.tsx';
import { ClearList } from '../../working/ClearList.tsx';
import type { SortState } from '../DataTable.tsx';

type SortValue = string | number;

/** A drop-down that narrows the list to rows matching one option. */
export interface ListFilter<Row> {
  /** Names the filter in the address and in the download record: `[a-z][a-z0-9_]*`. */
  key: string;
  label: string;
  /** The first option, which filters nothing, such as "Every status". */
  all: string;
  options: readonly { value: string; label: string }[];
  matches: (row: Row, value: string) => boolean;
}

/** A column of the CSV file. */
export interface ListCsvColumn<Row> {
  header: string;
  value: (row: Row) => CsvCell;
}

export interface ListViewOptions<Row> {
  /** Names the register in the download record, such as `progress_reports`. */
  list: string;
  /** What a row is, in the singular and the plural, such as "payee" and "payees". */
  noun: { one: string; other: string };
  rows: readonly Row[];
  /** Search over the text this gives for each row. */
  search?: { label: string; text: (row: Row) => string };
  filters?: readonly ListFilter<Row>[];
  /** What each sortable column sorts by, under the column's key. */
  sorts?: Readonly<Record<string, (row: Row) => SortValue>>;
  /** The order before anyone picks one. Without it, the rows' own order. */
  defaultSort?: SortState;
  /** Rows on a page. 50 unless said. */
  pageSize?: number;
  /** The CSV's columns. Without them, the list has no download. */
  csv?: readonly ListCsvColumn<Row>[];
  /**
   * The file name without its extension. The date is added. It may hold the
   * organisation's own words, such as an event's title: only letters, digits
   * and hyphens reach the file's name.
   */
  fileName?: string;
  /**
   * For a page that shows more than one list: what this one is called there,
   * such as "Coming up", and the prefix that keeps its search, filters, sort
   * and page apart from the others' in the address, such as `past`.
   */
  among?: { title: string; scope: string };
}

export interface ListView<Row> {
  /** The rows on the page shown. */
  rows: readonly Row[];
  /** Every row the search and filters match, in order. */
  matched: readonly Row[];
  /** For the DataTable. */
  sort: SortState | undefined;
  onSortChange: (sort: SortState) => void;
  /** Search, filters, the count and the download, above the table. */
  toolbar: ReactNode;
  /** Previous and next page, below the table, or nothing on one page. */
  pager: ReactNode;
  /** Whether a search or filter is narrowing the list. */
  narrowed: boolean;
  /** Takes every search and filter off. */
  clear: () => void;
}

const DEFAULT_PAGE_SIZE = 50;

/** Text as a search compares it, ignoring case, accents and which apostrophe or hyphen was typed. */
export const foldText = searchKey;

function compare(left: SortValue, right: SortValue): number {
  return typeof left === 'number' && typeof right === 'number'
    ? left - right
    : String(left).localeCompare(String(right), LANGUAGE, { numeric: true });
}

/** Offers text to the browser to save as a file; the text goes nowhere else. */
export function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const slug = (text: string) =>
  foldText(text)
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-|-$/g, '');

const count = (n: number, noun: { one: string; other: string }) =>
  `${formatNumber(n)} ${n === 1 ? noun.one : noun.other}`;

/**
 * Search, filter, sort, page and download a list the page has loaded. Put
 * `toolbar` above the DataTable, pass it `rows`, `sort` and `onSortChange`,
 * and put `pager` below it.
 */
export function useListView<Row>(options: ListViewOptions<Row>): ListView<Row> {
  const { rows, search, filters = [], sorts = {}, defaultSort, csv, noun } = options;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const scope = options.among?.scope;
  const key = (name: string) => (scope === undefined ? name : `${scope}.${name}`);

  const q = params.get(key('q')) ?? '';
  const chosen = new Map<string, string>();
  for (const filter of filters) {
    const value = params.get(key(filter.key));
    if (value !== null && filter.options.some((option) => option.value === value)) {
      chosen.set(filter.key, value);
    }
  }
  const sortKey = params.get(key('sort'));
  const sort: SortState | undefined =
    sortKey !== null && Object.hasOwn(sorts, sortKey)
      ? { key: sortKey, direction: params.get(key('dir')) === 'desc' ? 'descending' : 'ascending' }
      : defaultSort;

  const words = foldText(q).split(/\s+/).filter(Boolean);
  const matched = rows.filter((row) => {
    if (words.length > 0 && search !== undefined) {
      const text = foldText(search.text(row));
      if (!words.every((word) => text.includes(word))) return false;
    }
    return filters.every((filter) => {
      const value = chosen.get(filter.key);
      return value === undefined || filter.matches(row, value);
    });
  });
  const valueOf = sort === undefined ? undefined : sorts[sort.key];
  const ordered =
    valueOf === undefined
      ? matched
      : [...matched].sort(
          (a, b) => (sort?.direction === 'descending' ? -1 : 1) * compare(valueOf(a), valueOf(b)),
        );

  const pages = Math.max(1, Math.ceil(ordered.length / pageSize));
  const asked = Number.parseInt(params.get(key('page')) ?? '1', 10);
  const page = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), pages) : 1;
  const shown = ordered.slice((page - 1) * pageSize, page * pageSize);
  const narrowed = q !== '' || chosen.size > 0;

  /** Goes to the same page with these parameters changed; null takes one off. */
  const go = (change: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(location.search);
    for (const [name, value] of Object.entries(change)) {
      if (value === null || value === '') next.delete(key(name));
      else next.set(key(name), value);
    }
    if (!keepPage) next.delete(key('page'));
    const text = next.toString();
    navigate(`${location.pathname}${text === '' ? '' : `?${text}`}`, { replace: true });
  };

  const clear = () => {
    go(Object.fromEntries(['q', ...filters.map((filter) => filter.key)].map((key) => [key, null])));
  };

  const onSortChange = (next: SortState) => {
    go({ sort: next.key, dir: next.direction === 'descending' ? 'desc' : null });
  };

  const from = ordered.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, ordered.length);
  const summary =
    ordered.length <= pageSize
      ? narrowed
        ? `${formatNumber(ordered.length)} of ${count(rows.length, noun)} ${ordered.length === 1 || rows.length === 1 ? 'matches' : 'match'}`
        : count(ordered.length, noun)
      : `${formatNumber(from)} to ${formatNumber(to)} of ${count(ordered.length, noun)}${narrowed ? ' that match' : ''}`;

  const toolbar = (
    <Toolbar
      // The address may change under the field (Back, or Clear): start the field again from it.
      key={q}
      q={q}
      search={search}
      searchName={
        options.among === undefined
          ? undefined
          : `Search ${noun.other}: ${options.among.title.toLocaleLowerCase(LANGUAGE)}`
      }
      filters={filters}
      chosen={chosen}
      go={go}
      summary={summary}
      narrowed={narrowed}
      clear={clear}
      download={
        csv === undefined ? null : (
          <Download
            list={options.list}
            // A page with more than one list names each file apart: `events-past`.
            fileName={[
              slug(options.fileName ?? noun.other),
              ...(scope === undefined ? [] : [slug(scope)]),
            ]
              .filter((part) => part !== '')
              .join('-')}
            csv={csv}
            rows={ordered}
            filters={[...chosen].map(([name, value]) => recordedFilter(name, value))}
            searched={q !== ''}
          />
        )
      }
    />
  );

  const pager =
    pages <= 1 ? null : (
      <nav
        aria-label={
          options.among === undefined
            ? `Pages of ${noun.other}`
            : `Pages of ${noun.other}: ${options.among.title.toLocaleLowerCase(LANGUAGE)}`
        }
        className="flex flex-wrap items-center gap-4 text-body"
      >
        {page > 1 && (
          <Button
            variant="quiet"
            onClick={() => {
              go({ page: page - 1 === 1 ? null : String(page - 1) }, true);
            }}
          >
            Previous page
          </Button>
        )}
        <span className="text-muted">
          Page {page} of {pages}
        </span>
        {page < pages && (
          <Button
            variant="quiet"
            onClick={() => {
              go({ page: String(page + 1) }, true);
            }}
          >
            Next page
          </Button>
        )}
      </nav>
    );

  return { rows: shown, matched: ordered, sort, onSortChange, toolbar, pager, narrowed, clear };
}

interface ToolbarProps<Row> {
  q: string;
  search: ListViewOptions<Row>['search'];
  /** Names the search when the page has more than one. */
  searchName: string | undefined;
  filters: readonly ListFilter<Row>[];
  chosen: ReadonlyMap<string, string>;
  go: (change: Record<string, string | null>) => void;
  summary: string;
  narrowed: boolean;
  clear: () => void;
  download: ReactNode;
}

function Toolbar<Row>({
  q,
  search,
  searchName,
  filters,
  chosen,
  go,
  summary,
  narrowed,
  clear,
  download,
}: ToolbarProps<Row>) {
  const id = useId();
  const [words, setWords] = useState(q);
  // The words follow the address, so a search cleared from elsewhere on the page empties the box too.
  const [searched, setSearched] = useState(q);
  if (searched !== q) {
    setSearched(q);
    setWords(q);
  }
  return (
    <div className="flex flex-col gap-3">
      {(search !== undefined || filters.length > 0) && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          {search !== undefined && (
            <form
              role="search"
              aria-label={searchName}
              className="flex max-w-full min-w-0 items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                go({ q: words.trim() });
              }}
            >
              <FormField id={`${id}-q`} label={search.label} className="w-64 min-w-0 shrink">
                <Input
                  type="search"
                  value={words}
                  onChange={(event) => {
                    setWords(event.currentTarget.value);
                  }}
                />
              </FormField>
              <Button type="submit">Search</Button>
            </form>
          )}
          {filters.map((filter) => (
            <FormField
              key={filter.key}
              id={`${id}-${filter.key}`}
              label={filter.label}
              className="w-56 max-w-full"
            >
              <Select
                value={chosen.get(filter.key) ?? ''}
                onChange={(event) => {
                  go({ [filter.key]: event.currentTarget.value });
                }}
              >
                <option value="">{filter.all}</option>
                {filter.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p role="status" className="text-body text-muted">
          {summary}
        </p>
        {narrowed && (
          // The same control as the paged toolbar, with only what this list has.
          <ClearList search={search !== undefined} filters={filters.length > 0} onClear={clear} />
        )}
        <div className="sm:ml-auto">{download}</div>
      </div>
    </div>
  );
}

interface DownloadProps<Row> {
  list: string;
  fileName: string;
  csv: readonly ListCsvColumn<Row>[];
  rows: readonly Row[];
  filters: readonly string[];
  searched: boolean;
}

function Download<Row>({ list, fileName, csv, rows, filters, searched }: DownloadProps<Row>) {
  const allowed = useCan('platform.lists.download');
  const timeZone = useTenantTimeZone();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  if (!allowed || rows.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {state === 'failed' && (
        <p role="alert" className="text-body text-danger">
          The download did not work, so no file was made. Try again.
        </p>
      )}
      <Button
        aria-disabled={state === 'busy' || undefined}
        onClick={() => {
          if (state === 'busy') return;
          setState('busy');
          // The file is made first, so a download is recorded only when there is a file to save.
          let text: string;
          try {
            text = csvText(
              csv.map((column) => column.header),
              rows.map((row) => csv.map((column) => column.value(row))),
            );
          } catch {
            setState('failed');
            return;
          }
          call(recordListDownload, {
            body: { list, rows: rows.length, filters: [...filters], searched },
          }).then(
            () => {
              saveText(
                `${fileName}-${csvDay(new Date(), timeZone)}.csv`,
                text,
                'text/csv;charset=utf-8',
              );
              setState('idle');
            },
            () => {
              setState('failed');
            },
          );
        }}
      >
        Download CSV{' '}
        <span className="sr-only">
          of {formatNumber(rows.length)} {rows.length === 1 ? 'row' : 'rows'}
        </span>
      </Button>
    </div>
  );
}
