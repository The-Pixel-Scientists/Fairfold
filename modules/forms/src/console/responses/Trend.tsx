// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When responses came in, by the day, the week or the month, whichever the
// time they span is easiest to read by.

import { call } from '@pixel-scientists/domain/api';
import { formatDay, formatNumber } from '@pixel-scientists/domain/platform';
import {
  ChartPanel,
  DataTable,
  MonthColumns,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { getResponseTrend } from '../../contracts/index.ts';
import type { ResponseTrend, TrendUnit } from '../../contracts/index.ts';
import { plural } from './figures.ts';
import { queryOf, readKey } from './filters.ts';
import type { Filters } from './filters.ts';

type Point = ResponseTrend['points'][number];

function load(key: string): Promise<ResponseTrend> {
  const { formId, filters, zone } = readKey(key);
  return call(getResponseTrend, { params: { formId }, query: queryOf(filters, zone) });
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const monthOf = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1] ?? '';

/** "3 May 2027", "The week of 3 May 2027" or "May 2027". */
function named(unit: TrendUnit, from: string): string {
  if (unit === 'month') return `${monthOf(from)} ${from.slice(0, 4)}`;
  return unit === 'week' ? `The week of ${formatDay(from)}` : formatDay(from);
}

/** What fits under a column: "3 May" or "May". */
const short = (unit: TrendUnit) => (from: string) =>
  unit === 'month'
    ? monthOf(from).slice(0, 3)
    : `${String(Number(from.slice(8)))} ${monthOf(from).slice(0, 3)}`;

const unitWords: Record<TrendUnit, string> = { day: 'day', week: 'week', month: 'month' };

const columnsOf = (unit: TrendUnit): readonly Column<Point>[] => [
  { key: 'from', header: 'When', rowHeader: true, cell: ({ from }) => named(unit, from) },
  {
    key: 'received',
    header: 'Responses',
    align: 'end',
    cell: ({ received }) => formatNumber(received),
  },
];

function Chart({ unit, points }: ResponseTrend) {
  const each = unitWords[unit];
  const most = Math.max(...points.map(({ received }) => received));
  const [busiest, ...others] = points.filter(({ received }) => received === most);
  const when =
    busiest === undefined || others.length > 0
      ? `${unit === 'day' ? 'on' : 'in'} ${plural(others.length + 1, each, `${each}s`)}`
      : `${unit === 'day' ? 'on' : 'in'} ${named(unit, busiest.from).replace(/^The/, 'the')}`;
  return (
    <ChartPanel
      title="When responses came in"
      takeaway={`The most in one ${each} was ${formatNumber(most)}, ${when}.`}
      numbers={
        <DataTable
          caption={`Responses by ${each}`}
          columns={columnsOf(unit)}
          rows={points}
          rowKey={({ from }) => from}
        />
      }
    >
      <MonthColumns
        title={`Responses each ${each}`}
        series={[{ key: 'received', label: 'Responses', tone: 'info' }]}
        columns={points.map(({ from, received }) => ({ month: from, values: { received } }))}
        // Half a response is no gridline, so a short scale has none in the middle.
        format={(value) => (Number.isInteger(value) ? formatNumber(value) : '')}
        formatMonth={short(unit)}
        nameMonth={(from) => named(unit, from)}
      />
    </ChartPanel>
  );
}

/** Nothing is drawn until there are two points to compare. */
export function Trend({ formId, filters }: { formId: string; filters: Filters }) {
  const zone = useTenantTimeZone();
  const { state, retry } = useLoad(load, JSON.stringify({ formId, filters, zone }));
  return (
    <WhenLoaded state={state} label="Counting responses over time" retry={retry}>
      {(trend) =>
        trend.points.length < 2 ? (
          <p className="sr-only">
            {`${plural(trend.points.length, 'day', 'days')} of responses, too few to show over time.`}
          </p>
        ) : (
          <Chart {...trend} />
        )
      }
    </WhenLoaded>
  );
}
