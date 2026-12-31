// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Panel,
  RunningTotalChart,
  useLoad,
  useTenantDay,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import { plannedSeries, planWithin, spentSeries } from '../../contracts/index.ts';
import type { Budget, SpendReport, WorkDates } from '../../contracts/index.ts';
import { pounds } from './drafts.ts';
import { loadSpendHistory } from './loaders.ts';

const dates = dateFormatOf({
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const dateOf = (date: string) => dates.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));

/** The day a report was sent, where the organisation is. */
function SentOn({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{dateOf(tenantDay(at))}</>;
}

const share = (spent: number, committed: number) =>
  committed === 0 ? '–' : `${String(Math.round((spent / committed) * 100))}%`;

interface Row extends SpendReport {
  change: number | null;
}

const columnsIn = (currency: string): readonly Column<Row>[] => [
  {
    key: 'periodEnd',
    header: 'Spending up to',
    rowHeader: true,
    cell: (row) => dateOf(row.periodEnd),
  },
  {
    key: 'actual',
    header: 'Spent so far',
    align: 'end',
    cell: (row) => pounds(row.actualMinor, currency),
  },
  {
    key: 'share',
    header: 'Of committed',
    align: 'end',
    cell: (row) => share(row.actualMinor, row.committedMinor),
  },
  {
    key: 'change',
    header: 'Since the report before',
    align: 'end',
    cell: (row) =>
      row.change === null
        ? '–'
        : `${row.change >= 0 ? '+' : '−'}${pounds(Math.abs(row.change), currency)}`,
  },
  {
    key: 'reportedAt',
    header: 'Sent',
    align: 'end',
    cell: (row) => (
      <>
        <SentOn at={row.reportedAt} />
        {row.replacedFrom !== null && (
          <span className="block text-sm text-muted">
            Replaces a report for the same date, first sent <SentOn at={row.replacedFrom} />
          </span>
        )}
      </>
    ),
  },
];

function History({
  budget,
  work,
  reports,
}: {
  budget: Budget;
  work: WorkDates;
  reports: SpendReport[];
}) {
  if (reports.length === 0) {
    return (
      <p className="text-body text-muted">
        The grantee has not reported any spending yet. Each time they save their spending in the
        portal, it is kept here with the date it is up to.
      </p>
    );
  }
  const committed = budget.lines.reduce(
    (sum, line) => sum + (line.contractedMinor ?? line.plannedMinor),
    0,
  );
  const rows: Row[] = reports
    .map((report, index) => {
      const before = reports[index - 1];
      return {
        ...report,
        change: before === undefined ? null : report.actualMinor - before.actualMinor,
      };
    })
    .reverse();
  return (
    <div className="flex flex-col gap-4">
      <RunningTotalChart
        title="Spent so far, against the plan"
        points={spentSeries(reports)}
        pointsLabel="Spent"
        plan={planWithin(
          plannedSeries(
            budget.lines.map((line) => ({
              year: line.year,
              quarter: line.quarter,
              committedMinor: line.contractedMinor ?? line.plannedMinor,
            })),
          ),
          work.startsOn,
          work.endsOn,
        )}
        planLabel="Planned"
        ceiling={{ value: committed, label: 'Committed' }}
        format={(value) => pounds(value, budget.currency)}
        formatDate={dateOf}
      />
      {reports.some(({ replacedFrom }) => replacedFrom !== null) && (
        <p className="text-body text-muted">
          What a replaced report said is in the history of this submission.
        </p>
      )}
      <DataTable
        caption="Spending reports, latest first"
        captionHidden
        columns={columnsIn(budget.currency)}
        rows={rows}
        rowKey={(row) => row.periodEnd}
      />
    </div>
  );
}

/** What the grantee has reported spending over time, against the budget's plan. */
export function SpendHistorySection({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadSpendHistory, submissionId);
  return (
    <Panel title="Spending over time">
      <WhenLoaded state={state} label="Loading spending over time" retry={retry}>
        {(loaded) => <History {...loaded} />}
      </WhenLoaded>
    </Panel>
  );
}
