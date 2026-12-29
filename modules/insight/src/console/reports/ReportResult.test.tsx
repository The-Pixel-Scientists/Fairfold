// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ReportDefinition, ReportResult } from '../../contracts/index.ts';
import { barsOf, WarehouseResult } from './ReportResult.tsx';

afterEach(cleanup);

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2027-04-01T10:00:00.000Z';

const report: ReportDefinition = {
  id: id(1),
  kind: 'warehouse',
  name: 'Awards by programme',
  description: null,
  source: 'grants_application',
  measures: { [id(2)]: 'count' },
  groupBy: { [id(3)]: 'programme_title' },
  filters: {},
  version: 1,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
};

const result = (rows: ReportResult['rows'], grouped = true): ReportResult => ({
  run: {
    id: id(9),
    reportId: id(1),
    reportVersion: 1,
    kind: 'warehouse',
    outcome: 'shown',
    disclosureRuleVersion: null,
    ranAt: now,
    ranByMembershipId: id(8),
  },
  columns: [
    ...(grouped ? [{ itemId: id(3), role: 'group' as const }] : []),
    { itemId: id(2), role: 'measure' as const },
  ],
  rows,
  truncated: false,
  names: {},
});

describe('a warehouse report’s figures', () => {
  it('chart the first measure by group, with each figure in words', () => {
    render(
      <WarehouseResult
        report={report}
        result={result([
          ['Arts', 12],
          ['Safety', 30],
        ])}
      />,
    );

    const chart = screen.getByRole('list', {
      name: /Awards by programme: How many by group/,
    });
    expect(within(chart).getByText('Arts')).toBeTruthy();
    expect(within(chart).getByText('30')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Awards by programme: figures' })).toBeTruthy();
  });

  it('put a bar under its name in a narrow box, so a phone or a dashboard tile still draws the bar', () => {
    render(
      <WarehouseResult
        report={report}
        result={result([
          ['Arts', 12],
          ['Safety', 30],
        ])}
      />,
    );

    const chart = screen.getByRole('list', { name: /Awards by programme: How many by group/ });
    // The chart measures its own box, not the screen: a tile is narrow on a wide screen too.
    expect(chart.className).toContain('@container');
    const row = within(chart).getAllByRole('listitem')[0];
    expect(row?.className).toMatch(/(^| )grid-cols-1( |$)/);
    expect(row?.className).toContain('@md:grid-cols-');
    // Stacked, a long name wraps and breaks; beside its bar it is cut short, with the whole name on hover.
    const name = within(chart).getByText('Arts');
    expect(name.className).toContain('wrap-anywhere');
    expect(name.className).toContain('@md:truncate');
  });

  it('name a group with no value as not set, never as None', () => {
    render(
      <WarehouseResult
        report={report}
        result={result([
          ['Arts', 12],
          [null, 3],
        ])}
      />,
    );
    const table = screen.getByRole('table', { name: 'Awards by programme: figures' });
    expect(within(table).getByText('Not set')).toBeTruthy();
    expect(within(table).queryByText('None')).toBeNull();
  });

  it('draw no chart for a single figure or a result with no groups', () => {
    expect(barsOf(report, result([[42]], false))).toBeNull();
    render(<WarehouseResult report={report} result={result([['Arts', 12]])} />);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('say when scores the reader can’t see are left out of them', () => {
    const { rerender } = render(
      <WarehouseResult report={report} result={result([['Arts', 12]])} />,
    );
    expect(screen.queryByText(/leave out scores/)).toBeNull();
    rerender(
      <WarehouseResult report={report} result={{ ...result([['Arts', 12]]), leftOut: true }} />,
    );
    expect(screen.getByText(/^These figures leave out scores you can’t see/)).toBeTruthy();
  });
});

describe('money in a warehouse report (#244)', () => {
  const payments: ReportDefinition = {
    ...report,
    name: 'Payments by status',
    source: 'finance_payment',
    measures: { [id(2)]: 'sum.amount_minor' },
    groupBy: { [id(3)]: 'status', [id(4)]: 'currency' },
  };
  const status = { itemId: id(3), role: 'group' as const };
  const amount = { itemId: id(2), role: 'measure' as const };
  const columns = [status, { itemId: id(4), role: 'group' as const }, amount];

  it('shows each sum in the currency of its row when grouped by currency', () => {
    render(
      <WarehouseResult
        report={payments}
        chart={false}
        result={{
          ...result([]),
          columns,
          rows: [
            ['paid', 'GBP', 64_470_000],
            ['paid', 'EUR', 1_250_050],
          ],
        }}
      />,
    );
    expect(screen.getByText('£644,700')).toBeTruthy();
    expect(screen.getByText('€12,500.50')).toBeTruthy();
    expect(screen.queryByText(/added together/)).toBeNull();
  });

  it('says that currencies are added together when the report is not grouped by one', () => {
    render(
      <WarehouseResult
        report={{ ...payments, groupBy: { [id(3)]: 'status' } }}
        chart={false}
        result={{ ...result([['paid', 64_470_000]]), columns: [status, amount] }}
      />,
    );
    expect(screen.getByText('644,700.00')).toBeTruthy();
    expect(screen.getByText(/Group by currency to keep them apart/)).toBeTruthy();
  });
});

describe('a report over time and by record (#244)', () => {
  it('draws a figure by month as columns over time, each month in words', () => {
    render(
      <WarehouseResult
        report={{
          ...report,
          name: 'Applications by month',
          groupBy: { [id(3)]: 'month.submitted_at' },
        }}
        result={result([
          ['2026-03', 4],
          ['2026-04', 0],
          ['2026-05', 9],
        ])}
      />,
    );
    const chart = screen.getByRole('list', { name: /Applications by month: How many over time/ });
    expect(within(chart).getByText('March 2026: 4')).toBeTruthy();
    expect(within(chart).getByText('April 2026: 0')).toBeTruthy();
    expect(screen.getByText('Mar 2026')).toBeTruthy();
    // Under the last column, and in the table.
    expect(screen.getAllByText('May 2026')).toHaveLength(2);
    const table = screen.getByRole('table', { name: 'Applications by month: figures' });
    expect(
      within(table).getByRole('columnheader', { name: 'Submitted at, by month' }),
    ).toBeTruthy();
    expect(within(table).getByText('May 2026')).toBeTruthy();
  });

  it('draws money paid by quarter in one currency as columns over time, in that currency (#272)', () => {
    const paid: ReportDefinition = {
      ...report,
      name: 'Paid to grantees, by quarter',
      source: 'grants_payment',
      measures: { [id(2)]: 'sum.amount_minor' },
      groupBy: { [id(3)]: 'quarter.settled_on', [id(4)]: 'currency' },
    };
    const columns = [
      { itemId: id(3), role: 'group' as const },
      { itemId: id(4), role: 'group' as const },
      { itemId: id(2), role: 'measure' as const },
    ];
    render(
      <WarehouseResult
        report={paid}
        result={{
          ...result([]),
          columns,
          rows: [
            ['2026-Q1', 'GBP', 12_500_000],
            ['2026-Q2', 'GBP', 4_000_000],
          ],
        }}
      />,
    );
    const chart = screen.getByRole('list', { name: /Paid to grantees, by quarter: .* over time/ });
    // Every row is in pounds, so the columns say so in the figure, not the label (#287).
    expect(within(chart).getByText('January to March 2026: £125,000')).toBeTruthy();
    expect(screen.getByText('Highest: £125,000')).toBeTruthy();
    expect(screen.getByText('Q2 2026')).toBeTruthy();
  });

  it('charts the money where a report counts and adds up, without a currency every row shares (#287)', () => {
    const awards: ReportDefinition = {
      ...report,
      measures: { [id(2)]: 'count', [id(5)]: 'sum.amount_minor' },
      groupBy: { [id(3)]: 'programme_title', [id(4)]: 'currency' },
    };
    render(
      <WarehouseResult
        report={awards}
        result={{
          ...result([]),
          columns: [
            { itemId: id(3), role: 'group' as const },
            { itemId: id(4), role: 'group' as const },
            { itemId: id(2), role: 'measure' as const },
            { itemId: id(5), role: 'measure' as const },
          ],
          rows: [
            ['Neighbourhood Fund', 'GBP', 626, 312_500_000],
            ['Digital Inclusion Fund', 'GBP', 5, 4_250_000],
          ],
        }}
      />,
    );
    const chart = within(
      screen.getByRole('list', { name: 'Awards by programme: Sum of amount by group' }),
    );
    expect(chart.getByText('Neighbourhood Fund')).toBeTruthy();
    expect(chart.getByText('£3,125,000')).toBeTruthy();
    expect(chart.queryByText('626')).toBeNull();
    // The table keeps both figures and the currency.
    const table = within(screen.getByRole('table', { name: 'Awards by programme: figures' }));
    expect(table.getByText('626')).toBeTruthy();
    expect(table.getAllByText('GBP')).toHaveLength(2);
  });

  it('keeps the currency in each label where rows differ, with each figure in its own', () => {
    const bars = barsOf(
      {
        ...report,
        measures: { [id(2)]: 'sum.amount_minor' },
        groupBy: { [id(3)]: 'programme_title', [id(4)]: 'currency' },
      },
      {
        ...result([]),
        columns: [
          { itemId: id(3), role: 'group' as const },
          { itemId: id(4), role: 'group' as const },
          { itemId: id(2), role: 'measure' as const },
        ],
        rows: [
          ['Arts', 'GBP', 150_000],
          ['Arts', 'EUR', 200_000],
        ],
      },
    );
    expect(bars?.map(({ label, text }) => `${label}: ${text ?? ''}`)).toEqual([
      'Arts, GBP: £1,500',
      'Arts, EUR: €2,000',
    ]);
  });

  it('draws bars, not columns over time, when the periods hold more than one currency', () => {
    const bars = barsOf(
      { ...report, groupBy: { [id(3)]: 'quarter.settled_on', [id(4)]: 'currency' } },
      {
        ...result([]),
        columns: [
          { itemId: id(3), role: 'group' as const },
          { itemId: id(4), role: 'group' as const },
          { itemId: id(2), role: 'measure' as const },
        ],
        rows: [
          ['2026-Q1', 'GBP', 1],
          ['2026-Q1', 'EUR', 2],
        ],
      },
    );
    expect(bars?.map(({ short }) => short)).toEqual([undefined, undefined]);
  });

  it('names a quarter by its months', () => {
    render(
      <WarehouseResult
        report={{ ...report, groupBy: { [id(3)]: 'quarter.committed_on' } }}
        chart={false}
        result={result([['2026-Q1', 3]])}
      />,
    );
    expect(screen.getByText('January to March 2026')).toBeTruthy();
  });

  it('shows a programme by the name the result gives it, and an unnamed id as it is', () => {
    render(
      <WarehouseResult
        report={{ ...report, groupBy: { [id(3)]: 'programme_id' } }}
        chart={false}
        result={{
          ...result([
            [id(20), 5],
            [id(21), 2],
          ]),
          names: { [id(3)]: { [id(20)]: 'Young Makers Fund' } },
        }}
      />,
    );
    expect(screen.getByText('Young Makers Fund')).toBeTruthy();
    expect(screen.getByText(id(21))).toBeTruthy();
  });
});
