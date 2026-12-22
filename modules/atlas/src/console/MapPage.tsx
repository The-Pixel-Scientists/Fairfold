// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The map beside the choices, and under it the same facts as a table, broken
// down one way at a time. A place picked on the map narrows the table.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  cx,
  HorizontalBars,
  Link,
  MonthColumns,
  PageHeader,
  Panel,
  saveText,
  Select,
  FormField,
  useLoad,
  WhenLoaded,
  asProblem,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { dimensions, getFactsFile, regionName } from '../contracts/index.ts';
import type { Facts, MapView } from '../contracts/index.ts';
import { Choices } from './Choices.tsx';
import { Credits } from './Credits.tsx';
import { FactsTable } from './FactsTable.tsx';
import { choicesIn, loadFacts } from './loaders.ts';
import { Gate, LinkButton, Said } from './Page.tsx';
import { ATLAS_PATH, GRANTS_PATH, withChoices } from './paths.ts';
import { SavedViews } from './SavedViews.tsx';
import { SectionNav } from './SectionNav.tsx';
import { measures, measureWords, TileMap, type Measure } from './TileMap.tsx';
import { useChoices } from './useChoices.ts';
import { count, dimensionWords, money, shortMoney, shortYear, span } from './words.ts';

/** The table's facts, and the map's: every place, whichever one is picked. */
async function loadMap(search: string) {
  const choices = choicesIn(search);
  const everywhere = withChoices('', { ...choices, by: 'place', place: undefined }).slice(1);
  const mapOnly = (choices.by ?? 'place') === 'place' && choices.place === undefined;
  const [facts, places] = await Promise.all([
    loadFacts(search),
    mapOnly ? null : loadFacts(everywhere),
  ]);
  return { facts, places: places ?? facts };
}

const BARS = 12;

function Chart({ facts }: { facts: Facts }) {
  const { by, rows, currency } = facts;
  if (facts.total.amountMinor === 0) return null;
  if (by === 'year') {
    return rows.length < 2 ? null : (
      <MonthColumns
        title={`Others' money by year. The table under it holds the figures.`}
        series={[{ key: 'others', label: "Others' money", tone: 'info' }]}
        columns={rows.map((row) => ({
          month: row.label,
          values: { others: row.amountMinor },
        }))}
        format={(value) => shortMoney(value, currency)}
        formatMonth={shortYear}
        nameMonth={(year) => year}
      />
    );
  }
  if (by === 'place') return null;
  const shown = rows.slice(0, BARS);
  return (
    <HorizontalBars
      series={[{ name: "Others' money", fill: 'fill-info' }]}
      max={Math.max(1, ...shown.map(({ amountMinor }) => amountMinor))}
      rows={shown.map((row) => ({
        key: row.key,
        label: row.label,
        values: [{ value: row.amountMinor, text: shortMoney(row.amountMinor, currency) }],
      }))}
    />
  );
}

/** What is left out of the money, said where the money is. */
function LeftOut({ facts }: { facts: Facts }) {
  const { by, currency, otherCurrency, ownOtherCurrency, moreRows } = facts;
  const lines = [
    otherCurrency > 0 &&
      `${count(otherCurrency, 'grant')} in another currency ${otherCurrency === 1 ? 'is' : 'are'} counted, and not in any amount in ${currency}.`,
    ownOtherCurrency > 0 &&
      `So ${ownOtherCurrency === 1 ? 'is' : 'are'} ${count(ownOtherCurrency, 'grant')} of ours.`,
    by === 'theme' &&
      'A grant can have more than one theme, or none, so the rows do not add up to the total.',
    moreRows > 0 &&
      `${count(moreRows, 'smaller funder')} did not fit. The Funders page lists them all.`,
  ].filter((line) => line !== false);
  if (lines.length === 0) return null;
  return <p className="max-w-prose text-sm text-muted">{lines.join(' ')}</p>;
}

function Tabs({ choices }: { choices: MapView }) {
  const current = choices.by ?? 'place';
  return (
    <nav aria-label="Break it down by">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 border-b border-divider">
        {dimensions.map((by) => (
          <li key={by}>
            <Link
              to={withChoices('/funding-map/map', { ...choices, by })}
              aria-current={by === current ? 'true' : undefined}
              className={cx(
                'inline-flex min-h-target items-center border-b-2 text-body text-ink no-underline',
                by === current ? 'border-ink font-semibold' : 'border-transparent',
              )}
            >
              {dimensionWords[by].tab}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Loaded({ facts, places }: { facts: Facts; places: Facts }) {
  const { choices, change } = useChoices();
  const [measure, setMeasure] = useState<Measure>('amount');
  const [problem, setProblem] = useState('');
  const { currency, hasOwn, total } = facts;
  const about = choices.place === undefined ? '' : ` in ${regionName(choices.place)}`;

  async function download() {
    setProblem('');
    try {
      const { by = 'place', ...rest } = choices;
      const { name, csv } = await call(getFactsFile, { query: { ...rest, by } });
      saveText(name, csv, 'text/csv;charset=utf-8');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  return (
    <>
      <Choices choices={choices} change={change} from={facts.from} to={facts.to} />
      <SavedViews choices={choices} />
      <Panel
        title="Where the money goes"
        actions={
          <FormField id="measure" label="Show on the map">
            <Select
              value={measure}
              onChange={(event) => {
                const { value } = event.currentTarget;
                setMeasure(measures.find((known) => known === value) ?? 'amount');
              }}
            >
              {measures
                .filter((known) => hasOwn || !known.startsWith('own'))
                .map((known) => (
                  <option key={known} value={known}>
                    {measureWords[known]}
                  </option>
                ))}
            </Select>
          </FormField>
        }
      >
        <p className="max-w-prose text-body text-ink">
          Pick a place to see what is funded there. Pick it again to go back to everywhere.
        </p>
        <TileMap
          rows={places.rows}
          measure={measure}
          currency={currency}
          chosen={choices.place}
          onChoose={(place) => {
            change({ place: (place ?? undefined) as MapView['place'] });
          }}
        />
      </Panel>
      <Panel
        title="The same facts as a table"
        actions={
          <div className="flex flex-wrap gap-3">
            <LinkButton to={withChoices(GRANTS_PATH, { ...choices, by: undefined })}>
              See the grants
            </LinkButton>
            <Button onClick={() => void download()}>Download as CSV</Button>
          </div>
        }
      >
        <Said notice="" problem={problem} />
        <Tabs choices={choices} />
        <p className="max-w-prose text-body text-ink" role="status">
          Others gave {count(total.grants, 'grant')} worth {money(total.amountMinor, currency)}
          {about}, {span(facts.from, facts.to)}.
          {hasOwn &&
            ` We gave ${count(total.ownGrants, 'grant')} worth ${money(total.ownAmountMinor, currency)}.`}
        </p>
        <Chart facts={facts} />
        <FactsTable facts={facts} choices={choices} />
        <LeftOut facts={facts} />
      </Panel>
      <Credits credits={facts.credits} />
    </>
  );
}

function Page() {
  const { search } = useChoices();
  const { state, retry } = useLoad(loadMap, search);
  return (
    <>
      <PageHeader
        title="Map"
        description="Who funds what, and where, from the grants funders publish. Our own grants stand beside theirs and are never added in."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Map' }]}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the map" retry={retry}>
        {(loaded) => <Loaded {...loaded} />}
      </WhenLoaded>
    </>
  );
}

export default function MapPage() {
  return (
    <Gate permission="atlas.map.read" title="Map">
      <Page />
    </Gate>
  );
}
