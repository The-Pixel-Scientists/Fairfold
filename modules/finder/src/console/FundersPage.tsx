// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Checkbox,
  DataTable,
  Link,
  PageHeader,
  Tag,
  useCan,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { FunderSummary } from '../contracts/index.ts';
import { Find } from './Find.tsx';
import { FunderDialog } from './FunderDialog.tsx';
import { funderChoices, loadFunders } from './loaders.ts';
import { Gate, LinkButton, More, None } from './Page.tsx';
import { MissingRates } from './parts.tsx';
import { FINDER_PATH, funderPath, SUGGESTIONS_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useListChoices } from './useListChoices.ts';
import { usePages } from './usePages.ts';
import { count, money, number } from './words.ts';

const columnsIn = (currency: string): readonly Column<FunderSummary>[] => [
  {
    key: 'name',
    header: 'Funder',
    rowHeader: true,
    cell: (row) => (
      <span className="flex max-w-96 min-w-48 flex-wrap items-center gap-2 wrap-anywhere whitespace-normal">
        <Link to={funderPath(row.id)}>{row.name}</Link>
        {row.archived && <Tag>No longer followed</Tag>}
      </span>
    ),
  },
  {
    key: 'openFunds',
    header: 'Open funds',
    align: 'end',
    cell: (row) => number(row.openFunds),
  },
  { key: 'openBids', header: 'Open bids', align: 'end', cell: (row) => number(row.openBids) },
  {
    key: 'record',
    header: 'So far',
    cell: (row) =>
      row.won + row.lost === 0 ? (
        <None words="No bid decided yet" />
      ) : (
        `${number(row.won)} won, ${number(row.lost)} not`
      ),
  },
  {
    key: 'money',
    header: 'Money won',
    align: 'end',
    cell: (row) => (row.wonMinor === 0 ? <None /> : money(row.wonMinor, currency)),
  },
  {
    key: 'owner',
    header: 'Who keeps in touch',
    cell: (row) =>
      row.owner === null ? <None words="Nobody yet" /> : (row.owner.name ?? 'A former member'),
  },
];

function Page() {
  const manage = useCan('finder.bids.manage');
  const navigate = useNavigate();
  const { choices, key, change } = useListChoices(funderChoices);
  const { state, items, more, retry } = usePages(loadFunders, key);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Funders"
        description="Who you ask, or might. A funder here is a prospect: it needs no record under People and organisations."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Funders' }]}
        actions={
          <>
            <LinkButton to={SUGGESTIONS_PATH}>Find funders</LinkButton>
            {manage && (
              <Button
                variant="primary"
                onClick={() => {
                  setAdding(true);
                }}
              >
                Add a funder
              </Button>
            )}
          </>
        }
      >
        <SectionNav />
      </PageHeader>
      <Find
        label="Search funders"
        onFind={(search) => {
          change({ search });
        }}
      />
      <Checkbox
        label="Show the ones no longer followed"
        checked={choices.archived === 'true'}
        onCheckedChange={(archived) => {
          change({ archived: archived ? 'true' : undefined });
        }}
      />
      <WhenLoaded state={state} label="Loading funders" retry={retry}>
        {({ total, currency, missingRates }) => (
          <>
            <MissingRates currencies={missingRates} />
            <p role="status" className="text-body text-muted">
              {count(total, 'funder')}
              {choices.search === undefined ? '' : ` matching “${choices.search}”`}
            </p>
            <DataTable
              caption="Funders that match"
              captionHidden
              columns={columnsIn(currency)}
              rows={items}
              rowKey={(row) => row.id}
              empty="No funders match. Add one, or find some that pay for work like yours."
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
          </>
        )}
      </WhenLoaded>
      {adding && (
        <FunderDialog
          onClose={() => {
            setAdding(false);
          }}
          onSaved={({ id }) => {
            navigate(funderPath(id));
          }}
        />
      )}
    </>
  );
}

export default function FundersPage() {
  return (
    <Gate permission="finder.bids.read" title="Funders">
      <Page />
    </Gate>
  );
}
