// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DataTable,
  EmptyState,
  HorizontalBars,
  Link,
  PageHeader,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { ProgrammeDashboard } from '../../contracts/index.ts';
import { programmePath, PROGRAMMES_PATH } from '../programme/paths.ts';
import { useParam } from '../programme/Page.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { AwardedPaidYears } from './AwardedPaidYears.tsx';
import { loadProgrammeDashboard, percent, roundRows } from './dashboards.ts';
import { pounds } from './drafts.ts';
import { dashboardPath } from './paths.ts';

type RoundRow = ReturnType<typeof roundRows>[number];

const roundColumns: readonly Column<RoundRow>[] = [
  {
    key: 'round',
    header: 'Round',
    rowHeader: true,
    cell: (row) => <Link to={dashboardPath(row.id)}>{row.title}</Link>,
  },
  { key: 'sent', header: 'Sent', align: 'end', cell: (row) => row.submitted },
  { key: 'awarded', header: 'Grants', align: 'end', cell: (row) => row.awarded },
  { key: 'rate', header: 'Award rate', align: 'end', cell: (row) => row.awardRate },
  { key: 'budget', header: 'Budget', align: 'end', cell: (row) => pounds(row.budgetMinor) },
  { key: 'asked', header: 'Asked for', align: 'end', cell: (row) => pounds(row.askedMinor) },
  {
    key: 'over',
    header: 'Asked against budget',
    align: 'end',
    cell: (row) => row.oversubscribed,
  },
  {
    key: 'awardedMinor',
    header: 'Awarded',
    align: 'end',
    cell: (row) => pounds(row.awardedMinor),
  },
];

function Figures({ dashboard }: { dashboard: ProgrammeDashboard }) {
  const total = (pick: (row: ProgrammeDashboard['rounds'][number]) => number) =>
    dashboard.rounds.reduce((sum, row) => sum + pick(row), 0);
  const sent = total((row) => row.submitted);
  const awarded = total((row) => row.awarded);
  const paid = dashboard.years.reduce((sum, row) => sum + row.paidMinor, 0);
  const awardedMinor = total((row) => row.awardedMinor);
  return (
    <Stats
      label="Programme summary"
      items={[
        { label: 'Rounds', value: dashboard.rounds.length },
        { label: 'Applications sent', value: sent.toLocaleString('en-GB') },
        {
          label: 'Grants made',
          value: awarded.toLocaleString('en-GB'),
          detail: `${percent(awarded, sent)} of those sent`,
        },
        { label: 'Awarded', value: pounds(awardedMinor) },
        {
          label: 'Paid',
          value: pounds(paid),
          detail: `${percent(paid, awardedMinor)} of what was awarded`,
        },
      ]}
    />
  );
}

function RoundsPanel({ dashboard }: { dashboard: ProgrammeDashboard }) {
  const rows = roundRows(dashboard);
  // A prize or challenge asks for no money, so its rounds show only what was awarded.
  const asks = rows.some((row) => row.askedMinor > 0);
  const max = Math.max(
    1,
    ...rows.map((row) => Math.max(row.askedMinor, row.budgetMinor, row.awardedMinor)),
  );
  const busiest = [...rows].sort((a, b) => b.submitted - a.submitted)[0];
  return (
    <ChartPanel
      title="Rounds compared"
      takeaway={
        busiest === undefined || busiest.submitted === 0
          ? 'No round has had applications yet.'
          : `${busiest.title} drew the most applications (${String(busiest.submitted)}), with ${busiest.awardRate} awarded.`
      }
      summary={`${asks ? 'Paired bars' : 'Bars'} for ${rows.length === 1 ? 'one round' : `${String(rows.length)} rounds, oldest first`}. ${rows
        .map(
          (row) =>
            `${row.title}: ${asks ? `${pounds(row.askedMinor)} asked for, ` : ''}${pounds(row.awardedMinor)} awarded`,
        )
        .join('. ')}.`}
      numbers={
        <DataTable
          caption="Each round's figures"
          captionHidden
          columns={roundColumns}
          rows={rows}
          rowKey={(row) => row.id}
        />
      }
    >
      <HorizontalBars
        series={
          asks
            ? [
                { name: 'Asked for', fill: 'fill-edge' },
                { name: 'Awarded', fill: 'fill-accent' },
              ]
            : [{ name: 'Awarded', fill: 'fill-accent' }]
        }
        max={max}
        noteHeading="Award rate"
        rows={rows.map((row) => ({
          key: row.id,
          // Plain text: the chart is one image to a screen reader, so a link
          // inside it could not be reached. The numbers table links each round.
          label: (
            <>
              <span className="font-medium">{row.title}</span>
              <span className="block text-sm text-muted tabular-nums">
                {`${String(row.submitted)} sent, budget ${pounds(row.budgetMinor)}`}
              </span>
            </>
          ),
          note: row.awardRate,
          values: asks
            ? [
                { value: row.askedMinor, text: pounds(row.askedMinor) },
                { value: row.awardedMinor, text: pounds(row.awardedMinor) },
              ]
            : [{ value: row.awardedMinor, text: `${pounds(row.awardedMinor)} awarded` }],
        }))}
      />
    </ChartPanel>
  );
}

function ProgrammeDashboardDetail({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadProgrammeDashboard, programmeId);
  const loaded = state.status === 'ready' ? state.value : null;
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Programmes', to: PROGRAMMES_PATH },
          {
            label: loaded?.programme.title ?? 'Programme',
            to: programmePath(programmeId),
          },
          { label: 'Dashboard' },
        ]}
        title={loaded === null ? 'Programme dashboard' : `${loaded.programme.title}: dashboard`}
        description="Every round side by side, and what the programme awarded and paid each year."
      />
      <WhenLoaded state={state} label="Loading the programme's figures" retry={retry}>
        {(dashboard) =>
          dashboard.rounds.length === 0 ? (
            <EmptyState title="No rounds yet" headingLevel="h2">
              <p>Figures appear once the programme has a round.</p>
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-8">
              <Figures dashboard={dashboard} />
              <RoundsPanel dashboard={dashboard} />
              <AwardedPaidYears
                years={dashboard.years}
                money={(minor) => pounds(minor)}
                who="the programme"
              />
            </div>
          )
        }
      </WhenLoaded>
    </>
  );
}

/** A programme in figures: its rounds compared over time and its money by year. */
export default function ProgrammeDashboardPage() {
  const programmeId = useParam('programmeId');
  return (
    <ReadPage title="Programme dashboard">
      <ProgrammeDashboardDetail programmeId={programmeId} />
    </ReadPage>
  );
}
