// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything sent from phones, newest first, read a page at a time from the
// server. The filters are in the address, so a list can be bookmarked.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Link,
  PageHeader,
  Select,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import { listSubmissions, submissionQuerySchema, submissionStatuses } from '../contracts/index.ts';
import type { SubmissionPage, SubmissionQuery, SubmissionSummary } from '../contracts/index.ts';
import { FieldSections, Gate, useMore } from './Page.tsx';
import { FIELD_PATH, sendPath, SENDS_PATH } from './paths.ts';
import { counted, formatMoment, statusWords } from './words.ts';

const filterSchema = submissionQuerySchema.omit({ cursor: true });
type Filters = Omit<SubmissionQuery, 'cursor'>;

const loadSends = (query: Filters) => call(listSubmissions, { query });

const addressOf = (filters: Filters) => {
  const search = new URLSearchParams(
    Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return search === '' ? SENDS_PATH : `${SENDS_PATH}?${search}`;
};

const columnsFor = (zone: string, everyone: boolean): readonly Column<SubmissionSummary>[] => [
  {
    key: 'record',
    header: 'Record',
    rowHeader: true,
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
        <Link to={sendPath(row.id)}>{row.title ?? 'A record you cannot see'}</Link>
        <span className="text-sm font-normal text-muted">{row.kindLabel}</span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => <Tag tone={statusWords[row.status].tone}>{statusWords[row.status].label}</Tag>,
  },
  ...(everyone
    ? [
        {
          key: 'by',
          header: 'Sent by',
          cell: (row: SubmissionSummary) => row.sentBy.name ?? 'A former member',
        },
      ]
    : []),
  { key: 'phone', header: 'Phone', cell: (row) => row.phone },
  { key: 'finished', header: 'Finished', cell: (row) => formatMoment(row.capturedAt, zone) },
  { key: 'arrived', header: 'Arrived', cell: (row) => formatMoment(row.receivedAt, zone) },
  { key: 'changed', header: 'Answers', align: 'end', cell: (row) => row.changedCount },
  { key: 'photos', header: 'Photos', align: 'end', cell: (row) => row.photoCount },
];

function Rows({ first, filters }: { first: SubmissionPage; filters: Filters }) {
  const zone = useTenantTimeZone();
  const { rows, pager, all } = useMore(
    { rows: first.submissions, next: first.nextCursor },
    async (cursor) => {
      const page = await call(listSubmissions, { query: { ...filters, cursor } });
      return { rows: page.submissions, next: page.nextCursor };
    },
  );
  const columns = useMemo(
    () => columnsFor(zone, filters.whose === 'everyone'),
    [zone, filters.whose],
  );
  return (
    <>
      <p role="status" className="text-body text-muted">
        {all
          ? `Showing all ${counted(rows.length, 'one', 'of them')}, newest first.`
          : `Showing the newest ${formatNumber(rows.length)}.`}
      </p>
      <DataTable
        caption="Sent from phones, newest first"
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
      />
      {pager}
    </>
  );
}

function Choice({
  id,
  label,
  value,
  all,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string | undefined;
  all: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <FormField id={id} label={label}>
      <Select
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.currentTarget.value || undefined);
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

function Sends({ filters }: { filters: Filters }) {
  const oversee = useCan('field.sends.oversee');
  const navigate = useNavigate();
  const { state, retry } = useLoad(loadSends, filters);
  const change = (next: Partial<Record<keyof Filters, string | undefined>>) => {
    navigate(addressOf({ ...filters, ...next } as Filters));
  };
  const narrowed = Object.entries(filters).some(([key, value]) => key !== 'whose' && value);
  const kinds = state.status === 'ready' ? state.value.kinds : [];
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Field App', to: FIELD_PATH }, { label: 'Everything sent' }]}
        title="Everything sent"
        description="What came back from phones, what it changed, and what still needs someone to choose."
      >
        <FieldSections />
      </PageHeader>
      <div className="grid gap-4 rounded-lg border border-divider bg-surface p-4 sm:grid-cols-2 lg:grid-cols-5">
        <Choice
          id="status"
          label="Status"
          value={filters.status}
          all="Every status"
          options={submissionStatuses.map((status) => ({
            value: status,
            label: statusWords[status].label,
          }))}
          onChange={(status) => {
            change({ status });
          }}
        />
        {(kinds.length > 1 || filters.kind !== undefined) && (
          <Choice
            id="kind"
            label="Kind"
            value={filters.kind}
            all="Every kind"
            options={kinds.map(({ kind, label }) => ({ value: kind, label }))}
            onChange={(kind) => {
              change({ kind });
            }}
          />
        )}
        {oversee && (
          <Choice
            id="whose"
            label="Sent by"
            value={filters.whose === 'everyone' ? 'everyone' : undefined}
            all="Only me"
            options={[{ value: 'everyone', label: 'Everyone' }]}
            onChange={(whose) => {
              change({ whose });
            }}
          />
        )}
        <FormField id="from" label="Arrived from">
          <Input
            type="date"
            value={filters.from ?? ''}
            onChange={(event) => {
              change({ from: event.currentTarget.value || undefined });
            }}
          />
        </FormField>
        <FormField id="to" label="Arrived up to">
          <Input
            type="date"
            value={filters.to ?? ''}
            onChange={(event) => {
              change({ to: event.currentTarget.value || undefined });
            }}
          />
        </FormField>
      </div>
      <WhenLoaded state={state} label="Loading what was sent" retry={retry}>
        {(page) =>
          page.submissions.length === 0 ? (
            <EmptyState
              title={narrowed ? 'Nothing matches' : 'Nothing sent yet'}
              action={
                narrowed && (
                  <Button
                    onClick={() => {
                      navigate(
                        addressOf(filters.whose === 'everyone' ? { whose: 'everyone' } : {}),
                      );
                    }}
                  >
                    Clear the filters
                  </Button>
                )
              }
            >
              <p>
                {narrowed
                  ? 'Widen the dates or choose another status.'
                  : 'A record appears here once it comes back from a phone.'}
              </p>
            </EmptyState>
          ) : (
            <Rows
              key={page.submissions.map(({ id }) => id).join()}
              first={page}
              filters={filters}
            />
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function SendsPage() {
  const search = useSearch(filterSchema);
  const filters = search.success ? search.data : undefined;
  // useSearch gives the same object until the address changes, which is what useLoad goes by.
  const shown = useMemo(() => filters ?? {}, [filters]);
  return (
    <Gate permission="field.work.use" title="Everything sent">
      <Sends filters={shown} />
    </Gate>
  );
}
