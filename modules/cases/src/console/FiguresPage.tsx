// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Referrals, waits, caseloads and results over time, for whoever plans the
// work. Numbers alone: nothing here opens a case or names a client.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  ChartPanel,
  DataTable,
  EmptyState,
  HorizontalBars,
  MonthColumns,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import {
  caseFiguresQuerySchema,
  figureMonths,
  getCaseFigures,
  listFigureLists,
} from '../contracts/index.ts';
import type { CaseFigures, CaseFiguresQuery, CaseLists } from '../contracts/index.ts';
import { useFiguresExtensions } from './extensions.tsx';
import { CaseSections, Gate, None, SelectBox } from './Page.tsx';
import { CASES_PATH, FIGURES_PATH } from './paths.ts';
import { counted, formatMonth, labelOf } from './words.ts';

async function loadFigures(query: CaseFiguresQuery) {
  const [figures, { lists }] = await Promise.all([
    call(getCaseFigures, { query }),
    call(listFigureLists, {}),
  ]);
  return { figures, lists };
}

type Month = CaseFigures['months'][number];

const number = (value: number) => formatNumber(value);
/** Marks on a count's axis: a half of a person is not one. */
const whole = (value: number) => (Number.isInteger(value) ? number(value) : '');

const monthColumn: Column<Month> = {
  key: 'month',
  header: 'Month',
  rowHeader: true,
  cell: (row) => formatMonth(row.month, true),
};

const countColumn = (key: keyof Month, header: string): Column<Month> => ({
  key,
  header,
  align: 'end',
  cell: (row) => {
    const value = row[key];
    return typeof value === 'number' ? number(value) : <None said="Nobody started" />;
  },
});

const chartWords = {
  format: whole,
  formatMonth: (month: string) => formatMonth(month),
  nameMonth: (month: string) => formatMonth(month, true),
};

function People({ months }: { months: readonly Month[] }) {
  const last = months.at(-1);
  const first = months[0];
  if (last === undefined || first === undefined) return null;
  const now = last.waiting + last.open;
  return (
    <ChartPanel
      title="People being helped or waiting"
      takeaway={`${counted(last.open, 'open case', 'open cases')} now and ${counted(last.waiting, 'person', 'people')} waiting. At the end of ${formatMonth(first.month, true)} the two together were ${number(first.waiting + first.open)}${now === first.waiting + first.open ? ', the same as now' : ''}.`}
      footnote="As they stood at the end of each month, and today for this one."
      numbers={
        <DataTable
          caption="Open and waiting at the end of each month"
          columns={[monthColumn, countColumn('open', 'Open'), countColumn('waiting', 'Waiting')]}
          rows={months}
          rowKey={(row) => row.month}
        />
      }
    >
      <MonthColumns
        title="Open and waiting at the end of each month"
        series={[
          { key: 'open', label: 'Open', tone: 'info' },
          { key: 'waiting', label: 'Waiting to start', tone: 'warning' },
        ]}
        columns={months.map(({ month, open, waiting }) => ({ month, values: { open, waiting } }))}
        {...chartWords}
      />
    </ChartPanel>
  );
}

function Flow({ months }: { months: readonly Month[] }) {
  const sum = (key: 'referred' | 'opened' | 'closed' | 'declined') =>
    months.reduce((total, month) => total + month[key], 0);
  return (
    <ChartPanel
      title="Referrals"
      takeaway={`${counted(sum('referred'), 'referral', 'referrals')} in this time. ${number(sum('opened'))} were started, ${number(sum('declined'))} turned down and ${number(sum('closed'))} closed.`}
      footnote="The usual wait is the middle one of those started that month: half waited longer."
      numbers={
        <DataTable
          caption="What came in and what ended, by month"
          columns={[
            monthColumn,
            countColumn('referred', 'Referred'),
            countColumn('opened', 'Started'),
            countColumn('declined', 'Turned down'),
            countColumn('closed', 'Closed'),
            countColumn('waitDays', 'Usual wait in days'),
          ]}
          rows={months}
          rowKey={(row) => row.month}
        />
      }
    >
      <MonthColumns
        title="Referrals each month"
        series={[{ key: 'referred', label: 'Referrals', tone: 'info' }]}
        columns={months.map(({ month, referred }) => ({ month, values: { referred } }))}
        {...chartWords}
      />
    </ChartPanel>
  );
}

function Caseloads({ figures }: { figures: CaseFigures }) {
  const { caseloads, months } = figures;
  const nowOf = (row: CaseFigures['caseloads'][number]) => row.byMonth.at(-1) ?? 0;
  const [top] = caseloads;
  if (top === undefined) return null;
  const name = (row: CaseFigures['caseloads'][number]) =>
    row.name ?? (row.kind === 'team' ? 'A team that has gone' : 'A former member');
  const columns: readonly Column<CaseFigures['caseloads'][number]>[] = [
    { key: 'name', header: 'Caseload', rowHeader: true, cell: name },
    ...months.map(({ month }, index) => ({
      key: month,
      header: formatMonth(month, true),
      align: 'end' as const,
      cell: (row: CaseFigures['caseloads'][number]) => number(row.byMonth[index] ?? 0),
    })),
  ];
  return (
    <ChartPanel
      title="Caseloads"
      takeaway={
        nowOf(top) === 0
          ? 'Nobody has an open case in their caseload now.'
          : `${name(top)} has the most open cases now, with ${number(nowOf(top))}.`
      }
      footnote="A case that two people work on is in both of their caseloads. How hard each one is does not show here."
      numbers={
        <DataTable
          caption="Open cases in each caseload at the end of each month"
          columns={columns}
          rows={caseloads}
          rowKey={(row) => row.id}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Open cases', fill: 'fill-accent' }]}
        max={Math.max(1, ...caseloads.map(nowOf))}
        rows={caseloads
          .filter((row) => nowOf(row) > 0)
          .map((row) => ({
            key: row.id,
            label: name(row),
            values: [{ value: nowOf(row), text: number(nowOf(row)) }],
          }))}
      />
    </ChartPanel>
  );
}

function Shares({
  title,
  takeaway,
  rows,
}: {
  title: string;
  takeaway: string;
  rows: readonly { key: string; label: string; count: number }[];
}) {
  if (rows.length === 0) return null;
  return (
    <Panel title={title}>
      <p className="-mt-2 max-w-prose pb-2 text-body text-ink">{takeaway}</p>
      <HorizontalBars
        series={[{ name: title, fill: 'fill-accent' }]}
        max={Math.max(1, ...rows.map(({ count }) => count))}
        rows={rows.map(({ key, label, count }) => ({
          key,
          label,
          values: [{ value: count, text: number(count) }],
        }))}
      />
    </Panel>
  );
}

function Results({ outcomes }: { outcomes: CaseFigures['outcomes'] }) {
  if (outcomes.length === 0) return null;
  const columns: readonly Column<CaseFigures['outcomes'][number]>[] = [
    {
      key: 'name',
      header: 'Outcome',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">{row.name}</span>
      ),
    },
    { key: 'reached', header: 'Reached', align: 'end', cell: (row) => number(row.results.reached) },
    {
      key: 'partly',
      header: 'Partly reached',
      align: 'end',
      cell: (row) => number(row.results.partly),
    },
    {
      key: 'not',
      header: 'Not reached',
      align: 'end',
      cell: (row) => number(row.results.not_reached),
    },
    {
      key: 'share',
      header: 'Reached in full',
      align: 'end',
      cell: ({ results }) => {
        const all = results.reached + results.partly + results.not_reached;
        return all === 0 ? <None /> : `${String(Math.round((results.reached / all) * 100))}%`;
      },
    },
  ];
  return (
    <Panel title="What people reached">
      <p className="-mt-2 max-w-prose pb-3 text-body text-ink">
        From the cases closed in this time, against the outcomes in Impact.
      </p>
      <DataTable
        caption="Outcomes of the cases closed"
        captionHidden
        columns={columns}
        rows={outcomes}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}

function Charts({ figures, lists }: { figures: CaseFigures; lists: CaseLists }) {
  const { months, sources, endReasons, outcomes } = figures;
  const last = months.at(-1);
  if (months.every(({ referred, open, waiting }) => referred + open + waiting === 0)) {
    return (
      <EmptyState title="Nothing to count yet">
        <p>The figures start with the first referral.</p>
      </EmptyState>
    );
  }
  const waits = months.map(({ waitDays }) => waitDays).filter((days) => days !== null);
  const latest = waits.at(-1);
  const biggest = (rows: typeof sources, list: 'sources' | 'endReasons') =>
    rows[0] === undefined ? '' : labelOf(lists, list, rows[0].code);
  const rowsOf = (rows: typeof sources, list: 'sources' | 'endReasons') =>
    rows.map(({ code, count }) => ({ key: code, label: labelOf(lists, list, code), count }));
  return (
    <>
      <Stats
        label="Cases now"
        items={[
          { label: 'Open now', value: number(last?.open ?? 0), detail: 'Being worked on' },
          {
            label: 'Waiting now',
            value: number(last?.waiting ?? 0),
            detail: 'Accepted, not started',
          },
          {
            label: 'Usual wait',
            value:
              latest === undefined ? 'None started' : counted(Math.round(latest), 'day', 'days'),
            detail: 'Of those started most recently',
          },
          {
            label: 'Referred this month',
            value: number(last?.referred ?? 0),
            detail: 'So far',
          },
        ]}
      />
      <People months={months} />
      <Flow months={months} />
      <Caseloads figures={figures} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Shares
          title="Where referrals come from"
          takeaway={`Most often: ${biggest(sources, 'sources').toLowerCase()}.`}
          rows={rowsOf(sources, 'sources')}
        />
        <Shares
          title="Why cases end"
          takeaway={`Most often: ${biggest(endReasons, 'endReasons').toLowerCase()}.`}
          rows={rowsOf(endReasons, 'endReasons')}
        />
      </div>
      <Results outcomes={outcomes} />
    </>
  );
}

function Figures() {
  const navigate = useNavigate();
  const search = useSearch(caseFiguresQuerySchema);
  const found = search.success ? search.data : undefined;
  const query = useMemo<CaseFiguresQuery>(() => found ?? {}, [found]);
  const { state, retry } = useLoad(loadFigures, query);
  const extensions = useFiguresExtensions();
  const services = state.status === 'ready' ? state.value.figures.services : [];
  const change = (next: { months?: string; serviceId?: string }) => {
    const wanted = { ...query, ...next };
    const address = new URLSearchParams(
      Object.entries(wanted).filter((entry): entry is [string, string] => Boolean(entry[1])),
    ).toString();
    navigate(address === '' ? FIGURES_PATH : `${FIGURES_PATH}?${address}`);
  };
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Case Management', to: CASES_PATH }, { label: 'Figures' }]}
        title="Case figures"
        description="Every case counts here, including those you cannot open. A small number can point to one person, so think before you share it outside your organisation."
      >
        <CaseSections />
      </PageHeader>
      <div className="grid gap-4 rounded-lg border border-divider bg-surface p-4 sm:grid-cols-2">
        <SelectBox
          id="months"
          label="Going back"
          value={query.months ?? '12'}
          options={figureMonths.map((months) => ({
            value: String(months),
            label: `${String(months)} months`,
          }))}
          onChange={(months) => {
            change({ months });
          }}
        />
        <SelectBox
          id="serviceId"
          label="Service"
          value={query.serviceId ?? ''}
          none="Every service"
          options={services.map(({ id, name }) => ({ value: id, label: name ?? 'A service' }))}
          onChange={(serviceId) => {
            change({ serviceId });
          }}
        />
      </div>
      <WhenLoaded state={state} label="Counting" retry={retry}>
        {({ figures, lists }) => (
          <>
            <Charts figures={figures} lists={lists} />
            {extensions.map(({ key, Panels }) => (
              <Panels key={key} serviceId={query.serviceId} />
            ))}
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function FiguresPage() {
  return (
    <Gate permission="cases.figures.read" title="Case figures">
      <Figures />
    </Gate>
  );
}
