// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What needs doing, then the headline figures, where the money goes and the
// thinnest places. Every figure leads to the page it comes from.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ChartPanel,
  DataTable,
  HorizontalBars,
  Link,
  MonthColumns,
  Notice,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { regionName, setUp } from '../contracts/index.ts';
import type { MapQuery, Overview } from '../contracts/index.ts';
import { Credits } from './Credits.tsx';
import { loadOverview } from './loaders.ts';
import { Gate, LinkButton, Said } from './Page.tsx';
import {
  COMPARE_PATH,
  FUNDERS_PATH,
  GAPS_PATH,
  MAP_PATH,
  SOURCES_PATH,
  withChoices,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, failureWords, money, number, shortMoney, shortYear, span } from './words.ts';

interface Todo {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly to: string;
}

function todoOf({ todo, hasSources }: Overview, manage: boolean): Todo[] {
  const { failing, stale, unplaced, unplacedGrants, gapsDue, myGapsDue } = todo;
  return [
    ...(gapsDue === 0
      ? []
      : [
          {
            key: 'gaps',
            title: `Look again at ${count(gapsDue, 'gap')}`,
            detail:
              myGapsDue === 0
                ? 'The day set for each has come.'
                : `The day set for each has come. ${number(myGapsDue)} ${myGapsDue === 1 ? 'is' : 'are'} yours.`,
            to: `${GAPS_PATH}?show=due`,
          },
        ]),
    ...(hasSources ? failing : []).map(({ id, title, reason }) => ({
      key: id,
      title: `${title} did not load`,
      detail: `${failureWords[reason]} We try again every morning.`,
      to: SOURCES_PATH,
    })),
    ...(hasSources && stale > failing.length
      ? [
          {
            key: 'stale',
            title: `${count(stale, 'source')} ${stale === 1 ? 'has' : 'have'} not loaded for three days`,
            detail: 'Tell whoever runs Fairfold for you if it goes on.',
            to: SOURCES_PATH,
          },
        ]
      : []),
    ...(manage && unplaced > 0
      ? [
          {
            key: 'unplaced',
            title: `Say where ${count(unplaced, 'place')} ${unplaced === 1 ? 'belongs' : 'belong'}`,
            detail: `${count(unplacedGrants, 'grant')} ${unplacedGrants === 1 ? 'is' : 'are'} off the map until you do.`,
            to: SOURCES_PATH,
          },
        ]
      : []),
  ];
}

function TodoPanel({ items }: { items: readonly Todo[] }) {
  if (items.length === 0) {
    return (
      <Notice tone="success" title="Nothing needs doing">
        Gaps to look at again, and data that did not load, show here.
      </Notice>
    );
  }
  return (
    <Panel title="What needs doing">
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {items.map(({ key, title, detail, to }) => (
          <li key={key} className="py-3 first:pt-0 last:pb-0">
            <p className="text-body font-medium break-words text-ink">
              <Link to={to}>{title}</Link>
            </p>
            <p className="text-sm wrap-anywhere text-muted">{detail}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function SetUp({ manage, onDone }: { manage: boolean; onDone: () => void }) {
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  async function start() {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      await call(setUp, {});
      onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      setPending(false);
    }
  }
  return (
    <Panel title="Set up themes and stages">
      <p className="max-w-prose text-body text-ink">
        {manage
          ? 'Start from the usual causes and the usual steps a gap goes through. Rename, add to or retire any of them afterwards.'
          : 'Nobody has set up themes yet, so the map shows places, funders, sizes and years only. An administrator can do it from this page.'}
      </p>
      <Said notice="" problem={problem} />
      {manage && (
        <div>
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => void start()}
          >
            Use the usual ones
          </Button>
        </div>
      )}
    </Panel>
  );
}

function Years({ overview }: { overview: Overview }) {
  const { years, currency, hasOwn } = overview;
  type Year = Overview['years'][number];
  const columns: readonly Column<Year>[] = [
    { key: 'year', header: 'Year', rowHeader: true, cell: (row) => row.name },
    { key: 'grants', header: "Others' grants", align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'amount',
      header: "Others' money",
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
    ...(hasOwn
      ? ([
          {
            key: 'own',
            header: 'Our money',
            align: 'end',
            cell: (row) => money(row.ownAmountMinor, currency),
          },
        ] satisfies Column<Year>[])
      : []),
  ];
  const most = [...years].sort((a, b) => b.amountMinor - a.amountMinor)[0];
  if (most === undefined || most.amountMinor === 0) return null;
  return (
    <ChartPanel
      title="Year by year"
      takeaway={`Others gave most in ${most.name}: ${money(most.amountMinor, currency)}. The newest year is never complete, as funders publish after they award.`}
      numbers={
        <DataTable
          caption="Money each year"
          captionHidden
          columns={columns}
          rows={years}
          rowKey={(row) => row.name}
        />
      }
    >
      <MonthColumns
        title="Others' money each year"
        series={[{ key: 'others', label: "Others' money", tone: 'info' }]}
        columns={years.map(({ name, amountMinor }) => ({
          month: name,
          values: { others: amountMinor },
        }))}
        format={(value) => shortMoney(value, currency)}
        formatMonth={shortYear}
        nameMonth={(name) => name}
      />
    </ChartPanel>
  );
}

function Places({ overview }: { overview: Overview }) {
  const { places, currency, from, to } = overview;
  const top = places.filter(({ amountMinor }) => amountMinor > 0).slice(0, 6);
  if (top.length === 0) return null;
  return (
    <Panel
      title="Where others give most"
      actions={
        <LinkButton to={withChoices(MAP_PATH, { from: from.year, to: to.year })}>
          Open the map
        </LinkButton>
      }
    >
      <HorizontalBars
        series={[{ name: "Others' money", fill: 'fill-info' }]}
        max={top[0]?.amountMinor ?? 1}
        rows={top.map(({ place, amountMinor }) => ({
          key: place,
          label: (
            <Link to={withChoices(MAP_PATH, { place: place as MapQuery['place'], by: 'theme' })}>
              {regionName(place)}
            </Link>
          ),
          values: [{ value: amountMinor, text: shortMoney(amountMinor, currency) }],
        }))}
      />
    </Panel>
  );
}

function Thinnest({ overview }: { overview: Overview }) {
  type Pair = Overview['thinnest'][number];
  const columns: readonly Column<Pair>[] = [
    {
      key: 'theme',
      header: 'Theme',
      rowHeader: true,
      cell: (row) => <span className="block min-w-32 whitespace-normal">{row.theme}</span>,
    },
    { key: 'place', header: 'Place', cell: (row) => regionName(row.place) },
    { key: 'grants', header: "Others' grants", align: 'end', cell: (row) => number(row.grants) },
  ];
  if (overview.thinnest.length === 0) return null;
  return (
    <Panel
      title="Where few funders give"
      actions={<LinkButton to={COMPARE_PATH}>Compare every place and theme</LinkButton>}
    >
      <DataTable
        caption="Themes and places with the fewest grants"
        captionHidden
        columns={columns}
        rows={overview.thinnest}
        rowKey={(row) => `${row.place} ${row.themeId}`}
      />
    </Panel>
  );
}

function Loaded({ overview, onSetUp }: { overview: Overview; onSetUp: () => void }) {
  const manage = useCan('atlas.settings.manage');
  const { currency, from, to, todo, hasOwn } = overview;
  return (
    <>
      {!overview.isSetUp && <SetUp manage={manage} onDone={onSetUp} />}
      {!overview.hasSources && (
        <Notice title="There is no open data here yet">
          Whoever runs Fairfold for you chooses where it comes from. The self-hosting guide says
          how.
        </Notice>
      )}
      <TodoPanel items={todoOf(overview, manage)} />
      <Stats
        label={`Figures for ${span(from, to)}`}
        items={[
          {
            label: "Others' money",
            value: shortMoney(overview.amountMinor, currency),
            detail: span(from, to),
          },
          {
            label: "Others' grants",
            value: number(overview.grants),
            detail: <Link to={FUNDERS_PATH}>From {count(overview.funders, 'funder')}</Link>,
          },
          ...(hasOwn
            ? [
                {
                  label: 'Our money',
                  value: shortMoney(overview.ownAmountMinor, currency),
                  detail: `In ${count(overview.ownGrants, 'grant')}`,
                },
              ]
            : []),
          {
            label: 'Open gaps',
            value: number(todo.openGaps),
            detail: <Link to={GAPS_PATH}>See gaps</Link>,
          },
        ]}
      />
      <Years overview={overview} />
      <div className="grid items-start gap-stack xl:grid-cols-2 [&>*:only-child]:col-span-full">
        <Places overview={overview} />
        <Thinnest overview={overview} />
      </div>
      <Credits credits={overview.credits} />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadOverview);
  const [notice, setNotice] = useState('');
  return (
    <>
      <PageHeader
        title="Funding Map"
        description="Who funds what, and where, from the grants funders publish, with your own beside them."
        actions={
          <LinkButton to={MAP_PATH} variant="primary">
            Open the map
          </LinkButton>
        }
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the overview" retry={retry}>
        {(overview) => (
          <Loaded
            overview={overview}
            onSetUp={() => {
              setNotice(
                'Themes and stages are ready. Change any of them under Themes and Settings.',
              );
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function OverviewPage() {
  return (
    <Gate permission="atlas.map.read" title="Funding Map">
      <Page />
    </Gate>
  );
}
