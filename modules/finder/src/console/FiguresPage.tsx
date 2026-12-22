// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How bids have gone, by financial year. A bid counts as sent in the year it
// went and as won or lost in the year the funder answered, so a year's wins
// need not be of that year's bids.

import {
  ChartPanel,
  DataTable,
  FormField,
  HorizontalBars,
  Link,
  MonthColumns,
  Notice,
  PageHeader,
  Panel,
  Select,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { figureSplits } from '../contracts/index.ts';
import type { Figures, FiguresQuery, FigureSplit, Tally } from '../contracts/index.ts';
import { loadFigures } from './loaders.ts';
import { Gate } from './Page.tsx';
import { FINDER_PATH, funderPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, money, number, percent, shortMoney, shortYear } from './words.ts';

const splitWords = {
  funder: { title: 'By funder', header: 'Funder' },
  reason: { title: 'By main reason', header: 'Main reason' },
  owner: { title: 'By who looked after it', header: 'Looked after by' },
} as const satisfies Record<FigureSplit, { title: string; header: string }>;

const BARS = 10;

const tallyColumns = <T extends Tally>(currency: string): readonly Column<T>[] => [
  { key: 'sent', header: 'Sent', align: 'end', cell: (row) => number(row.sent) },
  {
    key: 'asked',
    header: 'Asked for',
    align: 'end',
    cell: (row) => money(row.askedMinor, currency),
  },
  { key: 'won', header: 'Won', align: 'end', cell: (row) => number(row.won) },
  { key: 'lost', header: 'Not successful', align: 'end', cell: (row) => number(row.lost) },
  { key: 'rate', header: 'Win rate', align: 'end', cell: (row) => percent(row.winRate) },
  { key: 'money', header: 'Money won', align: 'end', cell: (row) => money(row.wonMinor, currency) },
];

function Years({ figures: { years, currency } }: { figures: Figures }) {
  const best = years.toSorted((a, b) => b.wonMinor - a.wonMinor)[0];
  if (best === undefined || best.wonMinor === 0) return null;
  return (
    <ChartPanel
      title="Money won each year"
      takeaway={`The best year was ${best.name}, with ${money(best.wonMinor, currency)} from ${count(best.won, 'bid')}.`}
      footnote="Counted in the year the funder said yes."
      numbers={
        <DataTable
          caption="Bids by financial year"
          captionHidden
          columns={[
            { key: 'year', header: 'Year', rowHeader: true, cell: ({ name }) => name },
            ...tallyColumns<Figures['years'][number]>(currency),
          ]}
          rows={years}
          rowKey={({ year }) => String(year)}
        />
      }
    >
      <MonthColumns
        title="Money won by financial year"
        series={[{ key: 'won', label: 'Money won', tone: 'success' }]}
        columns={years.map(({ name, wonMinor }) => ({ month: name, values: { won: wonMinor } }))}
        format={(value) => shortMoney(value, currency)}
        formatMonth={shortYear}
        nameMonth={(name) => name}
      />
    </ChartPanel>
  );
}

function Split({ figures }: { figures: Figures }) {
  const { by, currency, rows } = figures;
  const { title, header } = splitWords[by];
  const paid = rows
    .filter(({ wonMinor }) => wonMinor > 0)
    .toSorted((a, b) => b.wonMinor - a.wonMinor)
    .slice(0, BARS);
  return (
    <Panel title={title}>
      {by === 'funder' && paid.length > 1 && (
        <HorizontalBars
          series={[{ name: 'Money won', fill: 'fill-success' }]}
          max={paid[0]?.wonMinor ?? 1}
          rows={paid.map((row) => ({
            key: row.id ?? row.name,
            label: row.name,
            values: [{ value: row.wonMinor, text: shortMoney(row.wonMinor, currency) }],
          }))}
        />
      )}
      <DataTable
        caption={`Bids ${title.toLowerCase()}`}
        captionHidden
        columns={[
          {
            key: 'name',
            header,
            rowHeader: true,
            cell: (row) => (
              <span className="block max-w-96 min-w-40 whitespace-normal">
                {by === 'funder' && row.id !== null ? (
                  <Link to={funderPath(row.id)}>{row.name}</Link>
                ) : (
                  row.name
                )}
              </span>
            ),
          },
          ...tallyColumns<Figures['rows'][number]>(currency),
        ]}
        rows={rows}
        rowKey={(row) => row.id ?? row.name}
        empty="No bids were sent or decided in these years."
      />
    </Panel>
  );
}

function Loaded({ figures, choose }: { figures: Figures; choose: (part: FiguresQuery) => void }) {
  const { total, currency, daysToHear, years, from, to, by } = figures;
  return (
    <>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        {(['from', 'to'] as const).map((edge) => (
          <FormField key={edge} id={edge} label={edge === 'from' ? 'First year' : 'Last year'}>
            <Select
              value={String(edge === 'from' ? from : to)}
              onChange={(event) => {
                const year = Number(event.currentTarget.value);
                // A first year after the last moves the last with it, and the other way round.
                choose(
                  edge === 'from'
                    ? { from: year, to: Math.max(year, to) }
                    : { from: Math.min(year, from), to: year },
                );
              }}
            >
              {years.map(({ year, name }) => (
                <option key={year} value={year}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
        ))}
        <FormField id="by" label="Split by">
          <Select
            value={by}
            onChange={(event) => {
              const { value } = event.currentTarget;
              choose({ by: figureSplits.find((each) => each === value) });
            }}
          >
            {figureSplits.map((value) => (
              <option key={value} value={value}>
                {splitWords[value].header}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <Stats
        label="How bids went in these years"
        items={[
          {
            label: 'Sent',
            value: number(total.sent),
            detail: `Asking for ${shortMoney(total.askedMinor, currency)}`,
          },
          {
            label: 'Win rate',
            value: percent(total.winRate),
            detail: `${number(total.won)} won, ${number(total.lost)} not successful`,
          },
          { label: 'Money won', value: shortMoney(total.wonMinor, currency) },
          {
            label: 'Typical wait to hear',
            value: daysToHear === null ? 'None yet' : count(daysToHear, 'day'),
          },
        ]}
      />
      {figures.otherCurrencies > 0 && (
        <Notice title="Some bids are in another currency">
          {count(figures.otherCurrencies, 'bid')} counted here, with the money left out, as nothing
          is converted.
        </Notice>
      )}
      <Years figures={figures} />
      <Split figures={figures} />
    </>
  );
}

function Page() {
  const [query, setQuery] = useState<FiguresQuery>({});
  const { state, retry } = useLoad(loadFigures, JSON.stringify(query));
  return (
    <>
      <PageHeader
        title="Figures"
        description="Win rate and money won, over the years and by funder, reason or person."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Figures' }]}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Adding up bids" retry={retry}>
        {(figures) => (
          <Loaded
            figures={figures}
            choose={(part) => {
              setQuery((before) => ({ ...before, ...part }));
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function FiguresPage() {
  return (
    <Gate permission="finder.bids.read" title="Figures">
      <Page />
    </Gate>
  );
}
