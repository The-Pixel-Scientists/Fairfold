// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Yearly figures: income beside spending for each year, and the same as a
// table. The overview, the profile and a shared copy all show them here.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { ChartPanel, DataTable, HorizontalBars } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import type { ProfileYear } from '../contracts/index.ts';
import { None } from './Page.tsx';
import { accountsWords, formatDay, money } from './words.ts';

export type Figures = Omit<ProfileYear, 'id' | 'documentId' | 'updatedAt'>;

const whole = (value: number | null) =>
  value === null ? <None words="Not given" /> : formatNumber(value);

const figureColumns: readonly Column<Figures>[] = [
  { key: 'year', header: 'Year to', rowHeader: true, cell: (row) => formatDay(row.endedOn) },
  {
    key: 'income',
    header: 'Income',
    align: 'end',
    cell: (row) => money(row.incomeMinor, row.currency),
  },
  {
    key: 'spending',
    header: 'Spending',
    align: 'end',
    cell: (row) => money(row.spendingMinor, row.currency),
  },
  {
    key: 'reserves',
    header: 'Free reserves',
    align: 'end',
    cell: (row) =>
      row.reservesMinor === null ? (
        <None words="Not given" />
      ) : (
        money(row.reservesMinor, row.currency)
      ),
  },
  { key: 'employees', header: 'Employees', align: 'end', cell: (row) => whole(row.employees) },
  { key: 'volunteers', header: 'Volunteers', align: 'end', cell: (row) => whole(row.volunteers) },
  { key: 'checked', header: 'Accounts', cell: (row) => accountsWords[row.accountsChecked] },
];

export function FiguresTable<Row extends Figures>({
  years,
  actions,
}: {
  years: readonly Row[];
  actions?: (row: Row) => ReactNode;
}) {
  const columns: readonly Column<Row>[] =
    actions === undefined
      ? figureColumns
      : [...figureColumns, { key: 'actions', header: 'Change', cell: actions }];
  return (
    <DataTable
      caption="Figures for each financial year, newest first"
      captionHidden
      columns={columns}
      rows={years}
      rowKey={(row) => row.endedOn}
    />
  );
}

/** Income and spending over the years. Only years in the newest one's currency can be compared. */
export function FiguresChart({ years }: { years: readonly Figures[] }) {
  const [latest] = years;
  if (latest === undefined) return null;
  const { currency } = latest;
  const shown = years.filter((year) => year.currency === currency).toReversed();
  const max = Math.max(1, ...shown.flatMap((year) => [year.incomeMinor, year.spendingMinor]));
  const over = latest.incomeMinor - latest.spendingMinor;
  return (
    <ChartPanel
      title="Income and spending"
      takeaway={
        over === 0
          ? `In the year to ${formatDay(latest.endedOn)}, spending matched income.`
          : `In the year to ${formatDay(latest.endedOn)}, spending was ${money(Math.abs(over), currency)} ${over > 0 ? 'below' : 'above'} income.`
      }
      summary={shown
        .map(
          (year) =>
            `Year to ${formatDay(year.endedOn)}: income ${money(year.incomeMinor, currency)}, spending ${money(year.spendingMinor, currency)}.`,
        )
        .join(' ')}
      numbers={<FiguresTable years={years} />}
    >
      <HorizontalBars
        series={[
          { name: 'Income', fill: 'fill-accent' },
          { name: 'Spending', fill: 'fill-edge' },
        ]}
        max={max}
        rows={shown.map((year) => ({
          key: year.endedOn,
          label: `Year to ${formatDay(year.endedOn)}`,
          values: [
            { value: year.incomeMinor, text: money(year.incomeMinor, currency) },
            { value: year.spendingMinor, text: money(year.spendingMinor, currency) },
          ],
        }))}
      />
    </ChartPanel>
  );
}
