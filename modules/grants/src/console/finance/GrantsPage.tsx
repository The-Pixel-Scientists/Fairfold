// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  csvDay,
  formatNumber,
  recordListDownload,
  type CustomField,
} from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Link,
  Notice,
  PageHeader,
  Select,
  Stats,
  Tag,
  buttonClassName,
  saveText,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  useTenantTimeZone,
  WhenLoaded,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import type { Column, SortState } from '@pixel-scientists/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  grantQuerySchema,
  grantSorts,
  grantSortSchema,
  grantStatuses,
  grantStatusSchema,
  ratingChecks,
  ratings,
  ratingWords,
  scorecardMeasures,
} from '../../contracts/index.ts';
import type { GrantQuery, GrantRegister, GrantRow } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { AsksLink } from '../colleagues/AsksLink.tsx';
import { WaitingLink } from '../submissions/messages/WaitingLink.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { formatDay } from '../submissions/words.tsx';
import { useCaseOfficerWord } from '../wording.ts';
import { pounds } from './drafts.ts';
import { Reasons } from '../ratings/parts.tsx';
import { RatingTag } from '../ratings/RatingTag.tsx';
import { registerCsv } from './registerCsv.ts';
import { AwardedPaidYears } from './AwardedPaidYears.tsx';
import { figureNotes, loadGrants, loadGrantYears, statusTones } from './grants.ts';
import { GRANT_PROGRESS_PATH, GRANTS_PATH, grantPath } from './paths.ts';

const NO_QUERY: GrantQuery = {};

const loadGrantsFor = (search: string) => {
  const parsed = grantQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return loadGrants(parsed.success ? parsed.data : NO_QUERY);
};

/** The register's address for these filters, leaving out what is not set. */
export function grantsSearch(query: GrantQuery): string {
  const entries = Object.entries(query).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
  );
  return entries.length === 0 ? '' : `?${new URLSearchParams(entries).toString()}`;
}

/** The sorted column, for the table: the next payment due first unless the query says otherwise. */
export function grantSortOf({ sort = 'next_payment', dir }: GrantQuery): SortState {
  return {
    key: sort,
    direction: (dir ?? grantSorts[sort]) === 'asc' ? 'ascending' : 'descending',
  };
}

/** The query in the order of the heading pressed, from its first page. A usual order stays out of the address. */
export function sortedBy(query: GrantQuery, { key, direction }: SortState): GrantQuery {
  const sort = grantSortSchema.parse(key);
  const dir = direction === 'ascending' ? 'asc' : 'desc';
  const usual = dir === grantSorts[sort];
  return {
    ...query,
    page: undefined,
    sort: usual && sort === 'next_payment' ? undefined : sort,
    dir: usual ? undefined : dir,
  };
}

const wrap = 'block min-w-40 max-w-64 wrap-anywhere whitespace-normal';

/** The own fields the register can filter by: list fields and yes-or-no fields. */
const filterable = (fields: readonly CustomField[]) =>
  fields.flatMap((field) => {
    if (field.type === 'yes_no') {
      return [
        {
          field,
          choices: [
            { key: 'yes', label: 'Yes' },
            { key: 'no', label: 'No' },
          ],
        },
      ];
    }
    return field.type === 'choice' || field.type === 'select' || field.type === 'multi_choice'
      ? [{ field, choices: field.options }]
      : [];
  });

/** The filters chosen, as the download records them: never the search words. */
const chosenFilters = (query: GrantQuery) =>
  (
    [
      'organisation',
      'programme',
      'status',
      'officer',
      'late',
      'rating',
      'check',
      'measure',
      'field',
      'value',
    ] as const
  ).flatMap((key) => {
    const value = query[key];
    return value === undefined ? [] : [`${key}=${value}`];
  });

function DownloadRegister({ query, total }: { query: GrantQuery; total: number }) {
  const allowed = useCan('platform.lists.download');
  const timeZone = useTenantTimeZone();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  if (!allowed || total === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {state === 'failed' && (
        <p role="alert" className="text-body text-danger">
          The download did not work, so no file was made. Try again.
        </p>
      )}
      <Button
        variant="secondary"
        aria-disabled={state === 'busy' || undefined}
        onClick={() => {
          if (state === 'busy') return;
          setState('busy');
          const every = { ...query, page: undefined, all: 'yes' as const };
          call(recordListDownload, {
            body: {
              list: 'grants',
              rows: total,
              filters: chosenFilters(query),
              searched: (query.q ?? '') !== '',
            },
          })
            .then(() => loadGrants(every))
            .then(
              (register) => {
                saveText(
                  `grants-${csvDay(new Date(), timeZone)}.csv`,
                  registerCsv(register, timeZone),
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
          of {formatNumber(total)} {total === 1 ? 'grant' : 'grants'}
        </span>
      </Button>
    </div>
  );
}

const columns: readonly Column<GrantRow>[] = [
  {
    key: 'organisation',
    header: 'Grantee',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <span className={wrap}>
        <Link to={grantPath(row.id)}>
          {row.organisation.name === '' ? 'Unnamed organisation' : row.organisation.name}
        </Link>
        <span className="block text-sm text-muted">
          {row.programme.title}, {row.round.title}
        </span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    cell: (row) => <Tag tone={statusTones[row.status]}>{grantStatuses[row.status]}</Tag>,
  },
  {
    key: 'rating',
    header: 'Rating',
    sortable: true,
    cell: ({ rating }) =>
      rating === null ? (
        <span className="text-muted">Not live</span>
      ) : (
        <span className="flex flex-col">
          <RatingTag rating={rating.rating} byHand={rating.byHand} />
          <span className="text-sm text-muted">
            <Reasons reasons={rating.reasons} />
          </span>
        </span>
      ),
  },
  {
    key: 'awarded',
    header: 'Awarded',
    sortable: true,
    align: 'end',
    cell: (row) => pounds(row.awardMinor, row.currency),
  },
  {
    key: 'paid',
    header: 'Paid',
    sortable: true,
    align: 'end',
    cell: (row) => pounds(row.paidMinor, row.currency),
  },
  {
    key: 'remaining',
    header: 'Still to pay',
    sortable: true,
    align: 'end',
    cell: (row) => pounds(row.remainingMinor, row.currency),
  },
  {
    key: 'next_payment',
    header: 'Next payment',
    sortable: true,
    cell: (row) =>
      row.nextPayment === null ? (
        <span className="text-muted">None due</span>
      ) : (
        <span className="block whitespace-nowrap">
          {formatDate(row.nextPayment.dueOn)}
          <span className="block text-sm text-muted">
            {pounds(row.nextPayment.amountMinor, row.currency)}
          </span>
        </span>
      ),
  },
  {
    key: 'next_report',
    header: 'Next report',
    sortable: true,
    cell: (row) =>
      row.nextReport === null ? (
        <span className="text-muted">None open</span>
      ) : (
        <span className="block min-w-36 whitespace-normal">
          {row.nextReport.late ? (
            <Tag tone="danger">
              {row.reportsLate === 1 ? '1 late' : `${String(row.reportsLate)} late`}
            </Tag>
          ) : (
            formatDate(row.nextReport.dueOn)
          )}
          <span className="block text-sm text-muted">{row.nextReport.title}</span>
        </span>
      ),
  },
];

/** Every column: the officer's is headed with the funder's own word for the role. */
function useColumns(): readonly Column<GrantRow>[] {
  const officer = useCaseOfficerWord();
  return useMemo(
    () => [
      ...columns,
      {
        key: 'officer',
        header: officer,
        sortable: true,
        cell: (row: GrantRow) =>
          row.officer === null ? (
            <span className="text-muted">Nobody yet</span>
          ) : (
            (row.officer.name ?? 'Unnamed member')
          ),
      },
      {
        key: 'decided',
        header: 'Decided',
        sortable: true,
        cell: (row: GrantRow) => formatDay(row.decidedAt),
      },
    ],
    [officer],
  );
}

function Filters({ query, register }: { query: GrantQuery; register: GrantRegister }) {
  const navigate = useNavigate();
  const [words, setWords] = useState(query.q ?? '');
  // The words follow the address, so a search cleared from elsewhere on the page empties the box too.
  const [searched, setSearched] = useState(query.q ?? '');
  if (searched !== (query.q ?? '')) {
    setSearched(query.q ?? '');
    setWords(query.q ?? '');
  }
  const go = (change: Partial<GrantQuery>) => {
    // A new filter starts again from the first page.
    navigate(`${GRANTS_PATH}${grantsSearch({ ...query, page: undefined, ...change })}`);
  };
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <form
        role="search"
        className="flex max-w-full min-w-0 items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          go({ q: words.trim() === '' ? undefined : words.trim() });
        }}
      >
        <FormField id="grants-q" label="Grantee" className="w-60 min-w-0">
          <Input
            type="search"
            value={words}
            onChange={(event) => {
              setWords(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      <FormField id="grants-programme" label="Programme" className="w-56">
        <Select
          value={query.programme ?? ''}
          onChange={(event) => {
            const value = event.currentTarget.value;
            go({ programme: value === '' ? undefined : value });
          }}
        >
          <option value="">Every programme</option>
          {register.programmes.map((programme) => (
            <option key={programme.id} value={programme.id}>
              {programme.title}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="grants-status" label="Status" className="w-56">
        <Select
          value={query.status ?? ''}
          onChange={(event) => {
            const chosen = grantStatusSchema.safeParse(event.currentTarget.value);
            go({ status: chosen.success ? chosen.data : undefined });
          }}
        >
          <option value="">Every status</option>
          {grantStatusSchema.options.map((status) => (
            <option key={status} value={status}>
              {grantStatuses[status]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="grants-rating" label="Rating" className="w-44">
        <Select
          value={query.rating ?? ''}
          onChange={(event) => {
            const chosen = grantQuerySchema.shape.rating.safeParse(event.currentTarget.value);
            go({ rating: chosen.success ? chosen.data : undefined });
          }}
        >
          <option value="">Any rating</option>
          {ratings.map((rating) => (
            <option key={rating} value={rating}>
              {ratingWords[rating].name}
            </option>
          ))}
          <option value="none">Not rated</option>
        </Select>
      </FormField>
      {[
        { id: 'grants-field', label: 'Your own fields', fields: filterable(register.fields) },
        {
          id: 'grants-figure',
          label: 'Figures from your warehouse',
          fields: filterable(register.figures),
        },
      ].map(({ id, label, fields }) => {
        if (fields.length === 0) return null;
        // One filter in the address, so choosing in one list clears the other.
        const chosen = fields.some(({ field }) => field.key === query.field);
        return (
          <FormField key={id} id={id} label={label} className="w-56">
            <Select
              value={
                chosen && query.field !== undefined && query.value !== undefined
                  ? `${query.field}=${query.value}`
                  : ''
              }
              onChange={(event) => {
                const [field, value] = event.currentTarget.value.split('=');
                go(
                  field === undefined || field === '' || value === undefined
                    ? { field: undefined, value: undefined }
                    : { field, value },
                );
              }}
            >
              <option value="">Any value</option>
              {fields.map(({ field, choices }) => (
                <optgroup key={field.key} label={field.label}>
                  {choices.map((choice) => (
                    <option key={choice.key} value={`${field.key}=${choice.key}`}>
                      {field.label}: {choice.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </FormField>
        );
      })}
      <div className="flex min-h-control flex-wrap items-center gap-x-5 gap-y-2">
        <Checkbox
          label="Only mine"
          checked={query.officer === 'me'}
          onCheckedChange={(checked) => {
            go({ officer: checked ? 'me' : undefined });
          }}
        />
        <Checkbox
          label="Only with a late report"
          checked={query.late === 'yes'}
          onCheckedChange={(checked) => {
            go({ late: checked ? 'yes' : undefined });
          }}
        />
      </div>
    </div>
  );
}

function Pager({ query, register }: { query: GrantQuery; register: GrantRegister }) {
  if (register.pages <= 1) return null;
  const to = (page: number) =>
    `${GRANTS_PATH}${grantsSearch({ ...query, page: page === 1 ? undefined : String(page) })}`;
  return (
    <nav aria-label="Pages of grants" className="flex flex-wrap items-center gap-4 text-body">
      {register.page > 1 && <Link to={to(register.page - 1)}>Previous page</Link>}
      <span className="text-muted">
        Page {register.page} of {register.pages}
      </span>
      {register.page < register.pages && <Link to={to(register.page + 1)}>Next page</Link>}
    </nav>
  );
}

const filtered = (query: GrantQuery) =>
  Object.keys(query).some(
    (key) =>
      key !== 'sort' &&
      key !== 'dir' &&
      key !== 'page' &&
      grantsSearch({ [key]: query[key as keyof GrantQuery] }) !== '',
  );

/** Which grants a figure on the scorecard opened, or null for a list that no figure did. */
function behindWords({ check, measure }: GrantQuery): string | null {
  if (check !== undefined)
    return `Grants red or amber on ${ratingChecks[check].label.toLowerCase()}`;
  switch (measure) {
    case undefined:
      return null;
    case 'spending':
      return `Grants counted in “${scorecardMeasures.spending.label}”`;
    case 'reports_on_time':
      return 'Grants with a report that was late in the last 12 months';
    case 'payments_on_time':
      return 'Grants with a payment that was late in the last 12 months';
  }
}

interface RegisterProps {
  query: GrantQuery;
  register: GrantRegister;
  /** True when a heading was just pressed: the list is read again, so its heading takes focus back. */
  sorted: boolean;
  onSort: (sort: SortState) => void;
  onSorted: () => void;
}

function Register({ query, register, sorted, onSort, onSorted }: RegisterProps) {
  const navigate = useNavigate();
  const { totals } = register;
  const table = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sorted) return;
    table.current?.querySelector<HTMLElement>('th[aria-sort] button')?.focus();
    onSorted();
  }, [sorted, onSorted]);
  const shown = useColumns();
  const notes = figureNotes(totals, register.currency);
  return (
    <div className="flex flex-col gap-5">
      <Stats
        label="Grant totals"
        items={[
          {
            label: 'Grants',
            value: String(totals.grants),
            detail: `${String(totals.live)} live`,
          },
          {
            label: 'Awarded',
            value: pounds(totals.awardedMinor, register.currency),
            detail:
              totals.unreleasedMinor === 0
                ? undefined
                : `Including ${pounds(totals.unreleasedMinor, register.currency)} not yet released`,
          },
          {
            label: 'Paid',
            value: pounds(totals.paidMinor, register.currency),
            detail:
              totals.awardedMinor === 0
                ? undefined
                : `${String(Math.round((totals.paidMinor / totals.awardedMinor) * 100))}% of the total awarded`,
          },
          {
            label: 'Still to pay',
            value: pounds(totals.remainingMinor, register.currency),
            detail: `${pounds(totals.dueSoonMinor, register.currency)} due in the next 90 days`,
          },
          {
            label: 'Late reports',
            value: String(totals.reportsLate),
            detail: totals.reportsLate === 0 ? 'Nothing to chase' : 'Across every grant shown',
          },
        ]}
      />
      {notes !== null && <p className="text-body text-muted">{notes}</p>}
      {register.missingRates.length > 0 && (
        <Notice tone="warning" title="Some grants are left out of these totals">
          No exchange rate is recorded yet for {register.missingRates.join(', ')}, so grants in{' '}
          {register.missingRates.length === 1 ? 'it' : 'them'} are not counted in the{' '}
          {register.currency} totals. Record a rate in Settings, Currencies.
        </Notice>
      )}
      {query.organisation !== undefined && (
        <Notice
          tone="info"
          title={`Grants to ${register.grants[0]?.organisation.name ?? 'one organisation'}`}
          action={
            <Link
              to={`${GRANTS_PATH}${grantsSearch({ ...query, organisation: undefined, page: undefined })}`}
            >
              Show every grant
            </Link>
          }
        >
          Only this organisation&apos;s grants are shown.
        </Notice>
      )}
      {behindWords(query) !== null && (
        <Notice
          tone="info"
          title={behindWords(query) ?? ''}
          action={
            <Link
              to={`${GRANTS_PATH}${grantsSearch({ ...query, check: undefined, measure: undefined, page: undefined })}`}
            >
              Show every grant
            </Link>
          }
        >
          The rating column says what was found on each.
        </Notice>
      )}
      <Filters query={query} register={register} />
      {register.grants.length === 0 ? (
        <EmptyState title={filtered(query) ? 'No grants match' : 'No grants yet'} headingLevel="h2">
          {filtered(query) ? (
            <>
              <p>Change the search or a filter to see more grants.</p>
              {/* The way the list is sorted stays as the member left it. */}
              <ClearList
                search
                onClear={() => {
                  navigate(`${GRANTS_PATH}${grantsSearch({ sort: query.sort, dir: query.dir })}`);
                }}
              />
            </>
          ) : (
            <p>A grant appears here once a decision awards an application an amount.</p>
          )}
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-muted">
              {formatNumber(totals.grants)} {totals.grants === 1 ? 'grant' : 'grants'}
            </p>
            <DownloadRegister query={query} total={totals.grants} />
          </div>
          <div ref={table}>
            <DataTable
              caption="Grants"
              columns={shown}
              rows={register.grants}
              rowKey={(row) => row.id}
              sort={grantSortOf(query)}
              onSortChange={onSort}
            />
          </div>
          <Pager query={query} register={register} />
          {!filtered(query) && <Years />}
        </>
      )}
    </div>
  );
}

/** Every grant's money by year (#281), under the whole register and not a filtered part of it. */
function Years() {
  const { state, retry } = useLoad(loadGrantYears);
  return (
    <WhenLoaded state={state} label="Loading the figures for each year" retry={retry}>
      {(figures) => (
        <AwardedPaidYears
          years={figures.years}
          money={(minor) => pounds(minor, figures.currency)}
          who="you"
        />
      )}
    </WhenLoaded>
  );
}

function Grants() {
  const search = useSearch(grantQuerySchema);
  const query = search.success ? search.data : NO_QUERY;
  // Keyed by the address's own text, so the list reloads when a filter changes and not otherwise.
  const { state, retry } = useLoad(loadGrantsFor, grantsSearch(query));
  const found = state.status === 'ready' ? state.value : null;
  useAnnounceFound(
    found,
    grantsSearch({ ...query, sort: undefined, dir: undefined, page: undefined }),
    found &&
      (found.grants.length === 0
        ? 'No grants match'
        : `${formatNumber(found.totals.grants)} ${found.totals.grants === 1 ? 'grant' : 'grants'}`),
  );
  const navigate = useNavigate();
  const seesProgress = useCan('grants.progress.read');
  const [sortedTo, setSortedTo] = useState<string | null>(null);
  const settled = useCallback(() => {
    setSortedTo(null);
  }, []);
  return (
    <>
      <PageHeader
        title="Grants"
        description="Every grant you have made: what it is worth, what has been paid, what is due next and what is late. Open a grant to see it whole."
        actions={
          <>
            {seesProgress && (
              <Link to={GRANT_PROGRESS_PATH} className={buttonClassName()}>
                How grants are doing
              </Link>
            )}
            <WaitingLink />
            <AsksLink />
          </>
        }
      />
      <WhenLoaded state={state} label="Loading the grants" retry={retry}>
        {(register) => (
          <Register
            query={query}
            register={register}
            sorted={sortedTo === grantsSearch(query)}
            onSort={(sort) => {
              const search = grantsSearch(sortedBy(query, sort));
              setSortedTo(search);
              navigate(`${GRANTS_PATH}${search}`, { replace: true });
            }}
            onSorted={settled}
          />
        )}
      </WhenLoaded>
    </>
  );
}

/** The grants register, for anyone who can read submissions. */
export default function GrantsPage() {
  return (
    <ReadPage title="Grants" what="grants">
      <Grants />
    </ReadPage>
  );
}
