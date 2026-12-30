// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  FormField,
  Link,
  PageHeader,
  Select,
  Tag,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { funderSorts } from '../contracts/index.ts';
import type { FunderSummary } from '../contracts/index.ts';
import { Choices } from './Choices.tsx';
import { Credits } from './Credits.tsx';
import { Find } from './Find.tsx';
import { loadFunders } from './loaders.ts';
import { Gate, More } from './Page.tsx';
import { ATLAS_PATH, funderPath, GRANTS_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useChoices } from './useChoices.ts';
import { usePages } from './usePages.ts';
import { formatDay, money, number } from './words.ts';

const sortWords = {
  amount: 'Most money first',
  grants: 'Most grants first',
  name: 'By name',
} as const satisfies Record<(typeof funderSorts)[number], string>;

function Page() {
  const { choices, change, search } = useChoices();
  const [words, setWords] = useState('');
  const [sort, setSort] = useState<(typeof funderSorts)[number]>('amount');
  const { state, items, more, retry } = usePages(
    loadFunders,
    JSON.stringify({ search, words, sort }),
  );
  const columns = (currency: string): readonly Column<FunderSummary>[] => [
    {
      key: 'name',
      header: 'Funder',
      rowHeader: true,
      cell: (row) => (
        <span className="flex max-w-96 min-w-48 flex-wrap items-center gap-2 wrap-anywhere whitespace-normal">
          <Link to={funderPath(row.id)}>{row.name}</Link>
          {row.isOwn && <Tag>This is us</Tag>}
        </span>
      ),
    },
    {
      key: 'grants',
      header: 'Grants',
      align: 'end',
      cell: (row) => (
        <Link to={withChoices(GRANTS_PATH, { ...choices, by: undefined, funder: row.id })}>
          {number(row.grants)}
          <span className="sr-only"> grants from {row.name}</span>
        </Link>
      ),
    },
    {
      key: 'amount',
      header: 'Money',
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
    { key: 'last', header: 'Last award', cell: (row) => formatDay(row.lastAwardedOn) },
  ];
  return (
    <>
      <PageHeader
        title="Funders"
        description="Who publishes grants for the places and causes you choose, and how much they give."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Funders' }]}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading funders" retry={retry}>
        {({ from, to, currency, credits }) => (
          <>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <Find label="Search funders by name" onFind={setWords} />
              <FormField id="sort" label="Order">
                <Select
                  value={sort}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setSort(funderSorts.find((known) => known === value) ?? 'amount');
                  }}
                >
                  {funderSorts.map((value) => (
                    <option key={value} value={value}>
                      {sortWords[value]}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <Choices choices={choices} change={change} from={from} to={to} />
            <DataTable
              caption="Funders with grants that match"
              captionHidden
              columns={columns(currency)}
              rows={items}
              rowKey={(row) => row.id}
              empty="No funders match. Try fewer choices, or more years."
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
            <Credits credits={credits} />
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function FundersPage() {
  return (
    <Gate permission="atlas.map.read" title="Funders">
      <Page />
    </Gate>
  );
}
