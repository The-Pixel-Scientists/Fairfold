// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DataTable,
  MonthColumns,
  Nothing,
  Panel,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { ProjectMonth } from '../contracts/index.ts';
import { money, monthName, monthsTakeaway, monthTick } from './words.ts';

const columns = (currency: string): readonly Column<ProjectMonth>[] => [
  { key: 'month', header: 'Month', rowHeader: true, cell: (row) => monthName(row.month) },
  {
    key: 'spent',
    header: 'Spent',
    align: 'end',
    cell: (row) => money(row.spentMinor, currency),
  },
  {
    key: 'promised',
    header: 'Still to pay',
    align: 'end',
    cell: (row) => money(row.promisedMinor, currency),
  },
];

/** What was spent and what falls due in each month. */
export function SpendingMonths({
  months,
  currency,
  of,
  span = '',
}: {
  months: readonly ProjectMonth[];
  currency: string;
  /** Whose spending it is, for the table's own name, such as "this project". */
  of: string;
  /** Which months these are, where they are not all of them. */
  span?: string;
}) {
  const today = useTenantToday();
  const takeaway = monthsTakeaway(months, currency);
  if (takeaway === null) {
    return (
      <Panel title="Spending by month">
        <Nothing>Nothing has been spent or is due yet.</Nothing>
      </Panel>
    );
  }
  return (
    <ChartPanel
      title="Spending by month"
      takeaway={takeaway}
      footnote={`${span}A contract's payment shows in the month it was paid, or is due. Money agreed with no payment planned is left out.`}
      numbers={
        <DataTable
          caption={`What ${of} spent and has still to pay in each month`}
          captionHidden
          columns={columns(currency)}
          rows={months}
          rowKey={(row) => row.month}
        />
      }
    >
      <MonthColumns
        title="Each month"
        series={[
          { key: 'spent', label: 'Spent', tone: 'success' },
          { key: 'promised', label: 'Still to pay', tone: 'info' },
        ]}
        columns={months.map((row) => ({
          month: row.month,
          values: { spent: row.spentMinor, promised: row.promisedMinor },
        }))}
        format={(minor) => money(minor, currency)}
        formatMonth={monthTick}
        nameMonth={monthName}
        now={today.slice(0, 7)}
      />
    </ChartPanel>
  );
}
