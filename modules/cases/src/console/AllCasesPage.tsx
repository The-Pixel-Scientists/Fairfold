// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every case the member can open, read a page at a time from the server.
// The filters are in the address, so a list can be bookmarked. What is
// typed in the search box is not: it is somebody's name.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useMemo, useState } from 'react';

import { caseAttention, caseQuerySchema, caseStates, listCases } from '../contracts/index.ts';
import type { CaseAttention, CasePage, CaseQuery } from '../contracts/index.ts';
import { CaseTable } from './CaseTable.tsx';
import { loadChoices } from './loaders.ts';
import type { Choices } from './loaders.ts';
import { CaseSections, Gate, LinkButton, SelectBox, useMore } from './Page.tsx';
import { ALL_CASES_PATH, CASES_PATH, NEW_CASE_PATH } from './paths.ts';
import { counted, stateWords } from './words.ts';

const filterSchema = caseQuerySchema.omit({ cursor: true, q: true });
type Filters = Omit<CaseQuery, 'cursor' | 'q'>;

const attentionWords: Readonly<Record<CaseAttention, string>> = {
  late: 'Late for contact, a review or a start',
  flagged: 'With a serious concern',
  nobody: 'With nobody working on it',
  review: 'Due a review',
};

const addressOf = (filters: Filters) => {
  const search = new URLSearchParams(
    Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return search === '' ? ALL_CASES_PATH : `${ALL_CASES_PATH}?${search}`;
};

const loadCases = (query: CaseQuery) => call(listCases, { query });

function Rows({
  first,
  query,
  lists,
}: {
  first: CasePage;
  query: CaseQuery;
  lists: Choices['lists'];
}) {
  const { rows, pager } = useMore({ rows: first.cases, next: first.nextCursor }, async (cursor) => {
    const page = await call(listCases, { query: { ...query, cursor } });
    return { rows: page.cases, next: page.nextCursor };
  });
  return (
    <>
      <p role="status" className="text-body text-muted">
        {rows.length === first.total
          ? counted(first.total, 'case', 'cases')
          : `Showing ${formatNumber(rows.length)} of ${counted(first.total, 'case', 'cases')}`}
      </p>
      <CaseTable caption="Cases you can open" rows={rows} lists={lists} />
      {pager}
    </>
  );
}

function List({ filters, choices }: { filters: Filters; choices: Choices }) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const query = useMemo<CaseQuery>(
    () => ({ ...filters, ...(q === '' ? {} : { q }) }),
    [filters, q],
  );
  const { state, retry } = useLoad(loadCases, query);
  const change = (next: Partial<Record<keyof Filters, string>>) => {
    navigate(addressOf({ ...filters, ...next } as Filters));
  };
  const narrowed =
    q !== '' || Object.entries(filters).some(([key, value]) => key !== 'sort' && Boolean(value));
  return (
    <>
      <form
        role="search"
        className="grid items-end gap-4 rounded-lg border border-divider bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          setQ(typed.trim());
        }}
      >
        <div className="flex items-end gap-2 sm:col-span-2">
          <div className="min-w-0 grow">
            <FormField id="q" label="Name or reference">
              <Input
                type="search"
                autoComplete="off"
                maxLength={100}
                value={typed}
                onChange={(event) => {
                  setTyped(event.currentTarget.value);
                  if (event.currentTarget.value === '') setQ('');
                }}
              />
            </FormField>
          </div>
          <Button type="submit">Search</Button>
        </div>
        <SelectBox
          id="view"
          label="Whose"
          value={filters.view ?? ''}
          none="All you can open"
          options={[{ value: 'mine', label: 'Yours and your teams’' }]}
          onChange={(view) => {
            change({ view });
          }}
        />
        <SelectBox
          id="state"
          label="Status"
          value={filters.state ?? ''}
          none="Every status"
          options={caseStates.map((value) => ({ value, label: stateWords[value].label }))}
          onChange={(next) => {
            change({ state: next });
          }}
        />
        <SelectBox
          id="serviceId"
          label="Service"
          value={filters.serviceId ?? ''}
          none="Every service"
          options={choices.options.services.map(({ id, name }) => ({
            value: id,
            label: name ?? 'A service',
          }))}
          onChange={(serviceId) => {
            change({ serviceId });
          }}
        />
        <SelectBox
          id="priority"
          label="Priority"
          value={filters.priority ?? ''}
          none="Every priority"
          options={choices.lists.priorities.map(({ code, label }) => ({ value: code, label }))}
          onChange={(priority) => {
            change({ priority });
          }}
        />
        <SelectBox
          id="only"
          label="Only those"
          value={filters.only ?? ''}
          none="No other limit"
          options={caseAttention.map((value) => ({ value, label: attentionWords[value] }))}
          onChange={(only) => {
            change({ only });
          }}
        />
        <SelectBox
          id="sort"
          label="Order"
          value={filters.sort ?? 'newest'}
          options={[
            { value: 'newest', label: 'Newest referral first' },
            { value: 'oldest', label: 'Oldest referral first' },
            { value: 'name', label: 'By family name' },
          ]}
          onChange={(sort) => {
            change({ sort });
          }}
        />
      </form>
      <WhenLoaded state={state} label="Loading cases" retry={retry}>
        {(page) =>
          page.cases.length === 0 ? (
            <EmptyState
              title={narrowed ? 'No case matches' : 'No cases you can open'}
              action={
                narrowed && (
                  <Button
                    onClick={() => {
                      setTyped('');
                      setQ('');
                      navigate(ALL_CASES_PATH);
                    }}
                  >
                    Clear the filters
                  </Button>
                )
              }
            >
              <p>
                {narrowed
                  ? 'A restricted case that you are not on is never shown here, even when it matches.'
                  : 'You see a case once you, or a team you are in, are put on it.'}
              </p>
            </EmptyState>
          ) : (
            <Rows
              key={page.cases.map(({ id }) => id).join()}
              first={page}
              query={query}
              lists={choices.lists}
            />
          )
        }
      </WhenLoaded>
    </>
  );
}

function Cases() {
  const search = useSearch(filterSchema);
  const found = search.success ? search.data : undefined;
  // useSearch gives the same object until the address changes, which is what useLoad goes by.
  const filters = useMemo(() => found ?? {}, [found]);
  const { state, retry } = useLoad(loadChoices);
  const write = useCan('cases.cases.write');
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Case Management', to: CASES_PATH }, { label: 'All cases' }]}
        title="All cases"
        description="Every case you can open. Each one shown here is added to that case's record of who has seen it."
        actions={
          write && (
            <LinkButton to={NEW_CASE_PATH} variant="primary">
              Add a referral
            </LinkButton>
          )
        }
      >
        <CaseSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading cases" retry={retry}>
        {(choices) => <List filters={filters} choices={choices} />}
      </WhenLoaded>
    </>
  );
}

export default function AllCasesPage() {
  return (
    <Gate permission="cases.cases.read" title="All cases">
      <Cases />
    </Gate>
  );
}
