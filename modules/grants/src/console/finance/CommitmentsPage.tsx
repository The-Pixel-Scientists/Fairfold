// SPDX-License-Identifier: AGPL-3.0-or-later

import { DataTable, PageHeader, Stats, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { CommitmentSchedule } from '../../contracts/index.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { pounds } from './drafts.ts';
import { loadCommitments } from './loaders.ts';

type Row = CommitmentSchedule['months'][number];

const monthFormat = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2027-04` as "April 2027". */
export const monthName = (month: string) => monthFormat.format(new Date(`${month}-01T00:00Z`));

const columns: readonly Column<Row>[] = [
  { key: 'month', header: 'Month', rowHeader: true, cell: (row) => monthName(row.month) },
  {
    key: 'liability',
    header: 'Liabilities',
    align: 'end',
    cell: (row) => pounds(row.liabilityMinor),
  },
  {
    key: 'contingent',
    header: 'Contingent',
    align: 'end',
    cell: (row) => pounds(row.contingentMinor),
  },
  {
    key: 'total',
    header: 'Total',
    align: 'end',
    cell: (row) => pounds(row.liabilityMinor + row.contingentMinor),
  },
  { key: 'payments', header: 'Payments', align: 'end', cell: (row) => row.payments },
];

function Schedule({ schedule }: { schedule: CommitmentSchedule }) {
  const total = (pick: (row: Omit<Row, 'month'>) => number) =>
    schedule.months.reduce((sum, row) => sum + pick(row), 0) + pick(schedule.later);
  return (
    <>
      <Stats
        label="Payments not yet made"
        items={[
          { label: 'Liabilities', value: pounds(total((row) => row.liabilityMinor)) },
          { label: 'Contingent', value: pounds(total((row) => row.contingentMinor)) },
          {
            label: 'Due after these months',
            value: pounds(schedule.later.liabilityMinor + schedule.later.contingentMinor),
          },
        ]}
      />
      <DataTable
        caption="Commitments by month"
        columns={columns}
        rows={schedule.months}
        rowKey={(row) => row.month}
      />
    </>
  );
}

function Commitments() {
  const { state, retry } = useLoad(loadCommitments);
  return (
    <>
      <PageHeader
        title="Commitments"
        description="Every scheduled payment not yet made, month by month for the next twelve months: liabilities you are bound to pay, and contingent payments that depend on a condition. A payment past its due date counts in this month."
      />
      <WhenLoaded state={state} label="Loading the commitments" retry={retry}>
        {(schedule) => <Schedule schedule={schedule} />}
      </WhenLoaded>
    </>
  );
}

/** The commitment schedule for the finance team. */
export default function CommitmentsPage() {
  return (
    <ReadPage title="Commitments">
      <Commitments />
    </ReadPage>
  );
}
