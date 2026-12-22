// SPDX-License-Identifier: AGPL-3.0-or-later

import { FormField, PageHeader, Select, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { bidShows, bidSorts } from '../contracts/index.ts';
import type { BidsQuery } from '../contracts/index.ts';
import { options } from './Fields.tsx';
import { Find } from './Find.tsx';
import { bidChoices, loadBids, loadFunderNames, loadOwners, loadStages } from './loaders.ts';
import { Gate, LinkButton, More } from './Page.tsx';
import { BidTable } from './parts.tsx';
import { FINDER_PATH, NEW_BID_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useListChoices } from './useListChoices.ts';
import { usePages } from './usePages.ts';
import { count, kindWords } from './words.ts';

const showWords = {
  open: 'Every open bid',
  ...kindWords,
  all: 'Every bid',
} as const satisfies Record<(typeof bidShows)[number], string>;

const sortWords = {
  deadline: 'Soonest date first',
  newest: 'Newest first',
  asked: 'Most money first',
} as const satisfies Record<(typeof bidSorts)[number], string>;

const loadFilters = async () => {
  const [{ stages }, { funders }, { owners }] = await Promise.all([
    loadStages(),
    loadFunderNames(),
    loadOwners(),
  ]);
  return { stages, funders, owners };
};

function Filters({
  choices,
  change,
}: {
  choices: BidsQuery;
  change: (part: Partial<BidsQuery>) => void;
}) {
  const { state } = useLoad(loadFilters);
  const { stages, funders, owners } =
    state.status === 'ready' ? state.value : { stages: [], funders: [], owners: [] };
  const show = choices.show ?? 'open';
  const within = stages.filter(
    ({ kind }) =>
      show === 'all' || kind === show || (show === 'open' && ['preparing', 'sent'].includes(kind)),
  );
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <FormField id="show" label="Show">
        <Select
          value={show}
          onChange={(event) => {
            const { value } = event.currentTarget;
            change({ show: bidShows.find((each) => each === value), stage: undefined });
          }}
        >
          {bidShows.map((value) => (
            <option key={value} value={value}>
              {showWords[value]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="stage" label="Stage">
        <Select
          value={choices.stage ?? ''}
          onChange={(event) => {
            change({ stage: event.currentTarget.value });
          }}
        >
          <option value="">Any stage</option>
          {options(within)}
        </Select>
      </FormField>
      <FormField id="funder" label="Funder">
        <Select
          className="max-w-72"
          value={choices.funder ?? ''}
          onChange={(event) => {
            change({ funder: event.currentTarget.value });
          }}
        >
          <option value="">Any funder</option>
          {options(funders)}
        </Select>
      </FormField>
      <FormField id="owner" label="Looked after by">
        <Select
          value={choices.owner ?? ''}
          onChange={(event) => {
            change({ owner: event.currentTarget.value });
          }}
        >
          <option value="">Anyone</option>
          {options(owners)}
        </Select>
      </FormField>
      <FormField id="sort" label="Order">
        <Select
          value={choices.sort ?? (['open', 'preparing'].includes(show) ? 'deadline' : 'newest')}
          onChange={(event) => {
            const { value } = event.currentTarget;
            change({ sort: bidSorts.find((each) => each === value) });
          }}
        >
          {bidSorts.map((value) => (
            <option key={value} value={value}>
              {sortWords[value]}
            </option>
          ))}
        </Select>
      </FormField>
    </div>
  );
}

function Page() {
  const write = useCan('finder.bids.manage');
  const { choices, key, change } = useListChoices(bidChoices);
  const { state, items, more, retry } = usePages(loadBids, key);
  return (
    <>
      <PageHeader
        title="Bids"
        description="Everything you have asked for, or are about to."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Bids' }]}
        actions={
          write && (
            <LinkButton to={NEW_BID_PATH} variant="primary">
              Start a bid
            </LinkButton>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Find
        label="Search bids"
        hint="By title, funder or fund."
        onFind={(search) => {
          change({ search });
        }}
      />
      <Filters choices={choices} change={change} />
      <WhenLoaded state={state} label="Loading bids" retry={retry}>
        {({ total }) => (
          <>
            <p role="status" className="text-body text-muted">
              {count(total, 'bid')}
              {choices.search === undefined ? '' : ` matching “${choices.search}”`}
            </p>
            <BidTable
              caption="Bids that match"
              bids={items}
              empty="No bids match. Try fewer choices."
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function BidsPage() {
  return (
    <Gate permission="finder.bids.read" title="Bids">
      <Page />
    </Gate>
  );
}
