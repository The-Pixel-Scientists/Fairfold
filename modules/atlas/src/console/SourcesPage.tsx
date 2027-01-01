// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  DataTable,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  Select,
  SummaryList,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { choosePlace, regionCodes, regionName } from '../contracts/index.ts';
import type { OpenSource, PlaceChoice, SourceList, Unplaced } from '../contracts/index.ts';
import { loadSources, loadUnplaced } from './loaders.ts';
import { Gate, More, Said } from './Page.tsx';
import { ATLAS_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { usePages } from './usePages.ts';
import { count, failureWords, formatDay, leftOutWords, number } from './words.ts';

function Source({ source }: { source: OpenSource }) {
  return (
    <Panel title={source.title}>
      {source.lastFailure !== null && (
        <Notice tone="warning" title="The last load did not work">
          {failureWords[source.lastFailure]}{' '}
          {source.loadedAt === null
            ? 'Nothing has loaded yet.'
            : 'The copy before it is still in use.'}{' '}
          We try again every morning.
        </Notice>
      )}
      <SummaryList
        items={[
          { term: 'Grants in use', value: number(source.grants) },
          {
            term: 'Loaded',
            value: source.loadedAt === null ? 'Not yet' : formatDay(source.loadedAt),
          },
          {
            term: 'Last checked',
            value: source.lastCheckedAt === null ? 'Not yet' : formatDay(source.lastCheckedAt),
          },
          ...(source.since === null
            ? []
            : [{ term: 'Awards kept from', value: formatDay(source.since) }]),
          { term: 'Credit', value: source.credit },
          {
            term: 'Licence',
            value: (
              <a href={source.licenceUrl} target="_blank" rel="noreferrer">
                {source.licence} <span className="sr-only">(opens in a new tab)</span>
              </a>
            ),
          },
          {
            term: 'Left out',
            value:
              source.leftOut.length === 0
                ? 'Nothing'
                : source.leftOut
                    .map(({ reason, grants }) => `${leftOutWords[reason]}: ${number(grants)}`)
                    .join('. '),
          },
          {
            term: 'Earlier loads',
            value:
              source.loads.length < 2
                ? 'None'
                : source.loads
                    .slice(1)
                    .map(
                      ({ finishedAt, grants }) =>
                        `${formatDay(finishedAt)}, ${count(grants, 'grant')}`,
                    )
                    .join('. '),
          },
        ]}
      />
    </Panel>
  );
}

const licenceColumns: readonly Column<SourceList['licences'][number]>[] = [
  {
    key: 'licence',
    header: 'Licence',
    rowHeader: true,
    cell: (row) =>
      row.licenceUrl === null ? (
        row.licence
      ) : (
        <a href={row.licenceUrl} target="_blank" rel="noreferrer">
          {row.licence} <span className="sr-only">(opens in a new tab)</span>
        </a>
      ),
  },
  { key: 'grants', header: 'Grants', align: 'end', cell: (row) => number(row.grants) },
];

function UnplacedPlaces() {
  const settle = useCan('atlas.settings.manage');
  const { state, items, more, retry } = usePages(loadUnplaced, null);
  const [chosen, setChosen] = useState<Readonly<Record<string, Unplaced>>>({});
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  async function choose({ key, name, updatedAt }: Unplaced, place: PlaceChoice['place']) {
    setNotice('');
    setProblem('');
    try {
      const saved = await call(choosePlace, { body: { key, place } }, { openedAt: updatedAt });
      setChosen((before) => ({ ...before, [key]: saved }));
      setNotice(
        place === null
          ? `${name} is off the map again.`
          : `${name} is now in ${regionName(place)}.`,
      );
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      if (hasChanged(error)) {
        setChosen({});
        retry();
      }
    }
  }

  const nowOf = (row: Unplaced) => chosen[row.key] ?? row;
  const columnsFor = (header: string): readonly Column<Unplaced>[] => [
    {
      key: 'name',
      header,
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-80 min-w-40 break-words whitespace-normal">{row.name}</span>
      ),
    },
    { key: 'grants', header: 'Grants', align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'place',
      header: 'Where it belongs',
      cell: (row) => {
        const now = nowOf(row);
        const { place } = now;
        return settle ? (
          <Select
            aria-label={`Where ${row.name} belongs`}
            className="min-w-48"
            value={place ?? ''}
            onChange={(event) => {
              const { value } = event.currentTarget;
              void choose(now, regionCodes.find((code) => code === value) ?? null);
            }}
          >
            <option value="">Not on the map</option>
            {regionCodes.map((code) => (
              <option key={code} value={code}>
                {regionName(code)}
              </option>
            ))}
          </Select>
        ) : place === null ? (
          'Not on the map'
        ) : (
          regionName(place)
        );
      },
    },
  ];
  return (
    <Panel title="Places we could not put on the map">
      <Said notice={notice} problem={problem} />
      <WhenLoaded state={state} label="Loading places" retry={retry}>
        {({ silent, own }) => (
          <div className="flex flex-col gap-4">
            <p className="max-w-prose text-body text-ink">
              Fairfold never guesses.{' '}
              {settle ? 'Say where each belongs' : 'An administrator can say where each belongs'}{' '}
              and its grants join the map here, for this workspace only.
              {silent > 0 &&
                ` Another ${count(silent, 'grant')} ${silent === 1 ? 'says' : 'say'} nothing at all about where, so nobody can place ${silent === 1 ? 'it' : 'them'}.`}
            </p>
            <DataTable
              caption="Places with no spot on the map, most grants first"
              captionHidden
              columns={columnsFor('Place, as the file gives it')}
              rows={items}
              rowKey={(row) => row.key}
              empty="None. Every place given is on the map."
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
            {own !== null && (own.places.length > 0 || own.silent > 0) && (
              <>
                <h3 className="pt-2 text-body font-semibold text-ink">Our own grants</h3>
                <p className="max-w-prose text-body text-ink">
                  Ours go on the map by the recipient&rsquo;s postcode. Some postcodes cross two
                  regions, so somebody has to say which.
                  {own.silent > 0 &&
                    ` ${count(own.silent, 'grant')} went to somebody with no UK postcode on record.`}
                </p>
                <DataTable
                  caption="Postcodes of our own grants, most grants first"
                  captionHidden
                  columns={columnsFor('Postcode')}
                  rows={own.places}
                  rowKey={(row) => row.key}
                  empty="None. Every postcode is on the map."
                />
              </>
            )}
          </div>
        )}
      </WhenLoaded>
    </Panel>
  );
}

function Page() {
  const { state, retry } = useLoad(loadSources);
  return (
    <>
      <PageHeader
        title="Where it comes from"
        description="The open data behind the map, who to credit, the licence it is used under, and what could not be used."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Where it comes from' }]}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading sources" retry={retry}>
        {({ sources, licences }) =>
          sources.length === 0 ? (
            <EmptyState title="No sources yet">
              <p>
                Whoever runs Fairfold for you chooses where open grants data comes from. The
                self-hosting guide says how. Your own grants still show on the map.
              </p>
            </EmptyState>
          ) : (
            <>
              {sources.map((source) => (
                <Source key={source.id} source={source} />
              ))}
              {licences.length > 0 && (
                <Panel title="Licences single publishers ask for">
                  <DataTable
                    caption="Licences by publisher, with how many grants each covers"
                    captionHidden
                    columns={licenceColumns}
                    rows={licences}
                    rowKey={(row) => `${row.licence} ${row.licenceUrl ?? ''}`}
                  />
                </Panel>
              )}
              <UnplacedPlaces />
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function SourcesPage() {
  return (
    <Gate permission="atlas.map.read" title="Where it comes from">
      <Page />
    </Gate>
  );
}
