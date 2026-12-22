// SPDX-License-Identifier: AGPL-3.0-or-later

import { ChartPanel, DataTable, MonthColumns } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { money, monthName, monthTick } from './words.ts';

export interface RaisedMonth {
  readonly month: string;
  readonly amountMinor: number;
}

/** What the months come to, in a sentence. */
function takeaway(months: readonly RaisedMonth[], currency: string): string {
  const total = months.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  const best = months.reduce((top, month) => (month.amountMinor > top.amountMinor ? month : top));
  return best.amountMinor === 0
    ? 'Nothing has come in yet.'
    : `${money(total, currency)} in all. The most in one month was ${money(best.amountMinor, currency)}, in ${monthName(best.month)}.`;
}

/** What came in each month. */
export function RaisedMonths({
  title,
  months,
  currency,
}: {
  title: string;
  months: readonly RaisedMonth[];
  currency: string;
}) {
  if (months.length === 0) return null;
  const columns: readonly Column<RaisedMonth>[] = [
    { key: 'month', header: 'Month', rowHeader: true, cell: ({ month }) => monthName(month) },
    {
      key: 'amount',
      header: 'Came in',
      align: 'end',
      cell: ({ amountMinor }) => money(amountMinor, currency),
    },
  ];
  return (
    <ChartPanel
      title={title}
      takeaway={takeaway(months, currency)}
      numbers={
        <DataTable
          caption={`${title}, in figures`}
          captionHidden
          columns={columns}
          rows={months}
          rowKey={({ month }) => month}
        />
      }
    >
      <MonthColumns
        title="Each month"
        series={[{ key: 'amount', label: 'Came in', tone: 'success' }]}
        columns={months.map(({ month, amountMinor }) => ({
          month,
          values: { amount: amountMinor },
        }))}
        format={(minor) => money(minor, currency)}
        formatMonth={monthTick}
        nameMonth={monthName}
      />
    </ChartPanel>
  );
}
