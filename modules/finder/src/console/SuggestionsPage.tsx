// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funders that open data says have paid for work like the organisation's.
// It says who has given, never who will.

import { regionName } from '@pixel-scientists/atlas/contracts';
import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Panel,
  SummaryList,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Suggestion } from '../contracts/index.ts';
import { FunderDialog } from './FunderDialog.tsx';
import { loadSuggestions } from './loaders.ts';
import { Gate, LinkButton, RowButton } from './Page.tsx';
import { FINDER_PATH, funderPath, FUNDERS_PATH, openFunderPath, SETTINGS_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { formatDay, money, number } from './words.ts';

function Page() {
  const { state, retry } = useLoad(loadSuggestions);
  const manage = useCan('finder.bids.manage');
  const map = useCan('atlas.map.read');
  const settings = useCan('finder.settings.manage');
  const navigate = useNavigate();
  const [adding, setAdding] = useState<Suggestion | null>(null);
  const change = settings && <LinkButton to={SETTINGS_PATH}>Change what you look for</LinkButton>;
  const columnsIn = (currency: string): readonly Column<Suggestion>[] => [
    {
      key: 'name',
      header: 'Funder',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-96 min-w-48 whitespace-normal">
          {map ? <Link to={openFunderPath(row.openFunderId)}>{row.name}</Link> : row.name}
        </span>
      ),
    },
    { key: 'grants', header: 'Grants like yours', align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'average',
      header: 'Average grant',
      align: 'end',
      cell: (row) => money(row.averageMinor, currency),
    },
    { key: 'last', header: 'Last one made', cell: (row) => formatDay(row.lastAwardedOn) },
    {
      key: 'yours',
      header: 'Yours',
      cell: (row) =>
        row.funderId !== null ? (
          <Link to={funderPath(row.funderId)}>One of your funders</Link>
        ) : manage ? (
          <RowButton
            about={row.name}
            onClick={() => {
              setAdding(row);
            }}
          >
            Add
          </RowButton>
        ) : (
          'Not yet'
        ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Find funders"
        description="Funders whose published grants went to work like yours, busiest first. Read what they have paid for before you ask."
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Funders', to: FUNDERS_PATH },
          { label: 'Find funders' },
        ]}
      />
      <SectionNav />
      <WhenLoaded state={state} label="Looking through published grants" retry={retry}>
        {({ mapOn, lookingFor, lookingIn, since, currency, suggestions }) => {
          if (!mapOn) {
            return (
              <EmptyState title="The Funding Map is off">
                <p>
                  Suggestions come from the grants other funders publish, which the Funding Map
                  holds. An administrator can turn it on under Tools.
                </p>
              </EmptyState>
            );
          }
          if (lookingFor.length + lookingIn.length === 0) {
            return (
              <EmptyState title="Say what you are looking for" action={change}>
                <p>
                  {settings
                    ? 'Add a few words your work goes by, and the places it happens, under Settings.'
                    : 'An administrator can add the words your work goes by, and the places it happens, under Settings.'}
                </p>
              </EmptyState>
            );
          }
          return (
            <>
              <Panel title="What was looked for" actions={change}>
                <SummaryList
                  items={[
                    {
                      term: 'Any of these words',
                      value: lookingFor.length === 0 ? 'Any words' : lookingFor.join(', '),
                    },
                    {
                      term: 'In any of these places',
                      value:
                        lookingIn.length === 0 ? 'Anywhere' : lookingIn.map(regionName).join(', '),
                    },
                    { term: 'Grants made since', value: formatDay(since) },
                  ]}
                />
              </Panel>
              <DataTable
                caption="Funders that have paid for work like yours"
                captionHidden
                columns={columnsIn(currency)}
                rows={suggestions}
                rowKey={(row) => row.openFunderId}
                empty="No published grant matches. Try plainer words, or more places."
              />
            </>
          );
        }}
      </WhenLoaded>
      {adding !== null && (
        <FunderDialog
          suggested={adding}
          onClose={() => {
            setAdding(null);
          }}
          onSaved={({ id }) => {
            navigate(funderPath(id));
          }}
        />
      )}
    </>
  );
}

export default function SuggestionsPage() {
  return (
    <Gate permission="finder.bids.read" title="Find funders">
      <Page />
    </Gate>
  );
}
